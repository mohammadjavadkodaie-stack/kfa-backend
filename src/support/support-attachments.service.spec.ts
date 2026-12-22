import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import type { Env } from '../config/env';
import { DocumentCryptoService } from '../documents/document-crypto.service';
import { EnvKeyWrapper } from '../documents/env-key-wrapper';
import { DocumentIngestService } from '../documents/ingest/document-ingest.service';
import { DocumentIngestError } from '../documents/ingest/ingest.errors';
import { FakeVirusScanner } from '../documents/ingest/testing/fake-virus-scanner';
import { buildJpeg, EXIF_SEGMENT } from '../documents/ingest/testing/image-fixtures';
import { InMemoryDocumentStorage } from '../documents/in-memory-document-storage';
import type { SupportNotices } from './support-notices';
import { SupportAttachmentsService } from './support-attachments.service';
import { SupportService } from './support.service';
import { InMemorySupportRepository } from './testing/in-memory-support';

const CALLER: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.USER };
const OTHER_CALLER: PolicySubject = {
  id: '22222222-2222-4222-8222-222222222222',
  role: Role.ATHLETE,
};
const OWNER: PolicySubject = { id: '55555555-5555-4555-8555-555555555555', role: Role.OWNER };
const REQUEST_ID = 'req-1';

/** base64 of exactly 32 bytes; a fake key, as the test environment uses. */
const MASTER_KEY = 'a2ZhLXRlc3Qtb25seS1kb2N1bWVudC1tYXN0ZXIta2U=';
const SECRET = 'test-only-support-download-secret-0123456789';

describe('SupportAttachmentsService', () => {
  let repository: InMemorySupportRepository;
  let audit: { record: jest.Mock };
  let storage: InMemoryDocumentStorage;
  let scanner: FakeVirusScanner;
  let service: SupportAttachmentsService;
  let threadId: string;
  let messageId: string;

  beforeEach(() => {
    repository = new InMemorySupportRepository();
    audit = { record: jest.fn(async () => ({})) };
    storage = new InMemoryDocumentStorage();
    scanner = new FakeVirusScanner('clean');

    const notices = {
      threadOpened: jest.fn(async () => undefined),
      repliedToCaller: jest.fn(async () => undefined),
    };
    const support = new SupportService(
      repository,
      notices as unknown as SupportNotices,
      audit as unknown as AuditService,
      { warn: jest.fn() } as unknown as PinoLogger,
    );
    const seeded = repository.seedThread({ ownerUserId: CALLER.id });

    threadId = seeded.thread.id;
    messageId = seeded.message.id;

    service = new SupportAttachmentsService(
      repository,
      support,
      new DocumentIngestService(scanner),
      new DocumentCryptoService(
        EnvKeyWrapper.fromEnv({ DOCUMENT_MASTER_KEY: MASTER_KEY } as never),
      ),
      storage,
      { DOCUMENT_VIEW_TOKEN_SECRET: SECRET } as unknown as Env,
      { warn: jest.fn() } as unknown as PinoLogger,
    );
  });

  it('stores the sanitized bytes encrypted and reports only the metadata', async () => {
    // The EXIF segment is where the GPS coordinates and the device name hide; the
    // pipeline strips it, so the source and what is kept are not the same bytes.
    const source = buildJpeg({ segments: [EXIF_SEGMENT] });
    const view = await service.upload(CALLER, messageId, {
      bytes: source,
      claimedMime: 'image/jpeg',
    });

    expect(view.id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(view.contentType).toBe('image/jpeg');
    expect(view.sizeBytes).toBeGreaterThan(0);
    expect(repository.attachments).toHaveLength(1);

    const row = repository.attachments[0];

    expect(row?.objectKey).toMatch(/^[0-9a-f-]{36}$/u);
    const stored = await storage.get(row?.objectKey ?? '');

    // The bucket holds ciphertext, never the picture.
    expect(stored.equals(source)).toBe(false);
    expect(stored.length).toBeGreaterThanOrEqual(row?.sizeBytes ?? 0);
    // The scanner saw the sanitized bytes, not the upload.
    expect(scanner.received).toHaveLength(1);
    expect(scanner.received[0]?.equals(source)).toBe(false);
  });

  it('refuses a message that is not the caller own', async () => {
    await expect(
      service.upload(OTHER_CALLER, messageId, { bytes: buildJpeg(), claimedMime: 'image/jpeg' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses an attachment once the thread is closed', async () => {
    repository.threads[0]!.status = 'CLOSED';

    await expect(
      service.upload(CALLER, messageId, { bytes: buildJpeg(), claimedMime: 'image/jpeg' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a fourth file on one message', async () => {
    for (let index = 0; index < 3; index += 1) {
      await service.upload(CALLER, messageId, { bytes: buildJpeg(), claimedMime: 'image/jpeg' });
    }

    await expect(
      service.upload(CALLER, messageId, { bytes: buildJpeg(), claimedMime: 'image/jpeg' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('has no way in for HTML, SVG or a script, whatever the type claims', async () => {
    const payloads = [
      Buffer.from('<html><script>alert(1)</script></html>', 'utf8'),
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        'utf8',
      ),
      Buffer.from('#!/bin/sh\nrm -rf /\n', 'utf8'),
    ];

    for (const bytes of payloads) {
      await expect(
        service.upload(CALLER, messageId, { bytes, claimedMime: 'image/png' }),
      ).rejects.toBeInstanceOf(DocumentIngestError);
    }

    expect(repository.attachments).toHaveLength(0);
  });

  it('refuses an infected file and stores nothing', async () => {
    scanner.behave('infected');

    await expect(
      service.upload(CALLER, messageId, { bytes: buildJpeg(), claimedMime: 'image/jpeg' }),
    ).rejects.toBeInstanceOf(DocumentIngestError);

    expect(repository.attachments).toHaveLength(0);
  });

  it('removes the blob again when the row cannot be written', async () => {
    repository.failInsertAttachmentWith = new Error('database down');
    const put = jest.spyOn(storage, 'put');

    await expect(
      service.upload(CALLER, messageId, { bytes: buildJpeg(), claimedMime: 'image/jpeg' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    // Nothing survives: no row, and no orphan blob either.
    expect(repository.attachments).toHaveLength(0);
    expect(put).toHaveBeenCalledTimes(1);
    expect(await storage.exists(put.mock.calls[0]?.[0] ?? '')).toBe(false);
  });

  it('serves the file again and again through a short-lived link', async () => {
    const source = buildJpeg();
    const expected = await new DocumentIngestService(new FakeVirusScanner('clean')).process({
      bytes: source,
      claimedMime: 'image/jpeg',
    });
    const view = await service.upload(CALLER, messageId, {
      bytes: source,
      claimedMime: 'image/jpeg',
    });
    const link = await service.issueLink(CALLER, view.id, REQUEST_ID);

    expect(link.path.startsWith('/support/files/')).toBe(true);
    expect(link.expiresInSeconds).toBeGreaterThan(0);

    const token = link.path.split('/').pop() ?? '';
    const first = await service.redeem(token);
    const second = await service.redeem(token);

    expect(first.contentType).toBe('image/jpeg');
    expect(first.bytes.equals(expected.bytes)).toBe(true);
    expect(second.bytes.equals(first.bytes)).toBe(true);
  });

  it('answers a tampered link like a missing file', async () => {
    const view = await service.upload(CALLER, messageId, {
      bytes: buildJpeg(),
      claimedMime: 'image/jpeg',
    });
    const link = await service.issueLink(CALLER, view.id, REQUEST_ID);
    const token = link.path.split('/').pop() ?? '';

    await expect(service.redeem(`${token}x`)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.redeem('')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a link to somebody else attachment', async () => {
    const view = await service.upload(CALLER, messageId, {
      bytes: buildJpeg(),
      claimedMime: 'image/jpeg',
    });

    await expect(service.issueLink(OTHER_CALLER, view.id, REQUEST_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('audits an owner download and refuses it when the chain cannot record it', async () => {
    const view = await service.upload(CALLER, messageId, {
      bytes: buildJpeg(),
      claimedMime: 'image/jpeg',
    });

    await service.issueLink(OWNER, view.id, REQUEST_ID);

    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'support.owner_downloaded', actorId: OWNER.id }),
    );

    audit.record.mockImplementation(async (input: { action: string }) => {
      if (input.action === 'support.owner_downloaded') throw new Error('chain unavailable');

      return {};
    });

    await expect(service.issueLink(OWNER, view.id, REQUEST_ID)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('turns the feature off when no signing secret is configured', async () => {
    const support = new SupportService(
      repository,
      {
        threadOpened: jest.fn(async () => undefined),
        repliedToCaller: jest.fn(async () => undefined),
      } as unknown as SupportNotices,
      audit as unknown as AuditService,
      { warn: jest.fn() } as unknown as PinoLogger,
    );
    const withoutSecret = new SupportAttachmentsService(
      repository,
      support,
      new DocumentIngestService(scanner),
      new DocumentCryptoService(
        EnvKeyWrapper.fromEnv({ DOCUMENT_MASTER_KEY: MASTER_KEY } as never),
      ),
      storage,
      {} as unknown as Env,
      { warn: jest.fn() } as unknown as PinoLogger,
    );
    const view = await withoutSecret.upload(CALLER, messageId, {
      bytes: buildJpeg(),
      claimedMime: 'image/jpeg',
    });

    await expect(withoutSecret.issueLink(CALLER, view.id, REQUEST_ID)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(withoutSecret.redeem('anything.anything')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  // The thread id is only read to keep the fixture honest about which thread it is.
  it('keeps the attachment inside the thread the message belongs to', async () => {
    const view = await service.upload(CALLER, messageId, {
      bytes: buildJpeg(),
      claimedMime: 'image/jpeg',
    });

    expect(repository.attachments[0]?.threadId).toBe(threadId);
    expect(repository.attachments[0]?.id).toBe(view.id);
  });
});
