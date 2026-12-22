import { parseOwnerSeatsArgs } from './owner-seats';

describe('owner-seats argv', () => {
  it('parses a provisioning run', () => {
    expect(
      parseOwnerSeatsArgs([
        'provision',
        '--seat',
        'emergency',
        '--email',
        'Owner@KFA.example',
        '--username',
        'owner_two',
        '--password-stdin',
      ]),
    ).toEqual({
      command: 'provision',
      seat: 'emergency',
      email: 'owner@kfa.example',
      username: 'owner_two',
    });
  });

  it('requires the password on stdin, never as an argument', () => {
    expect(
      parseOwnerSeatsArgs([
        'provision',
        '--seat',
        'primary',
        '--email',
        'a@b.co',
        '--username',
        'abc',
      ]),
    ).toEqual({ error: '--password-stdin is required' });
  });

  it('refuses an unknown seat, command or flag', () => {
    expect(parseOwnerSeatsArgs(['disable', '--seat', 'second'])).toMatchObject({
      error: expect.any(String),
    });
    expect(parseOwnerSeatsArgs(['destroy'])).toEqual({ error: 'unknown command' });
    expect(parseOwnerSeatsArgs(['disable', '--seat', 'primary', '--force'])).toMatchObject({
      error: expect.any(String),
    });
  });

  it('takes a six-digit code and nothing else for confirm', () => {
    expect(parseOwnerSeatsArgs(['confirm', '--seat', 'emergency', '--code', '123456'])).toEqual({
      command: 'confirm',
      seat: 'emergency',
      code: '123456',
    });
    expect(
      parseOwnerSeatsArgs(['confirm', '--seat', 'emergency', '--code', '12ab56']),
    ).toMatchObject({
      error: expect.any(String),
    });
  });

  it('accepts the flagless status command only', () => {
    expect(parseOwnerSeatsArgs(['status'])).toEqual({ command: 'status' });
    expect(parseOwnerSeatsArgs(['status', '--seat', 'primary'])).toMatchObject({
      error: expect.any(String),
    });
  });
});
