import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { AdminTranslationsController } from './admin-translations.controller';
import { AthleteTranslationsController } from './athlete-translations.controller';
import { PrismaContentTranslationRepository } from './prisma-content-translation.repository';
import { PrismaTranslationSources } from './prisma-translation-sources';
import { TRANSLATION_SOURCE } from './translation-sources';
import { CONTENT_TRANSLATION_REPOSITORY } from './translations.repository';
import { TranslationsService } from './translations.service';

/**
 * The other languages of the site's content (stage 33).
 *
 * The module exports `TranslationsService` so the public surfaces (the resume,
 * the hero, the archive, the companies and the season champion card) can print
 * a reader's language without knowing how a translation is stored. Both panel
 * controllers are session surfaces, so the module applies `noStoreMiddleware`
 * to them: no proxy ever keeps another editor's draft.
 */
@Module({
  imports: [AuthModule],
  controllers: [AdminTranslationsController, AthleteTranslationsController],
  providers: [
    TranslationsService,
    { provide: CONTENT_TRANSLATION_REPOSITORY, useClass: PrismaContentTranslationRepository },
    { provide: TRANSLATION_SOURCE, useClass: PrismaTranslationSources },
  ],
  exports: [TranslationsService],
})
export class TranslationsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStoreMiddleware).forRoutes(AdminTranslationsController);
    consumer.apply(noStoreMiddleware).forRoutes(AthleteTranslationsController);
  }
}
