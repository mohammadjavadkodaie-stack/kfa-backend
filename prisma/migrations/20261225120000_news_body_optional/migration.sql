-- Stage 34: a news item may carry no body text.
--
-- The body of a news item was required in Persian from stage 28, so every
-- item had to print a paragraph under its title. A poster-only item - the
-- picture is the news, the title says what it is - has no body at all; the
-- column becomes nullable and the title stays the one required text of an item.

ALTER TABLE "news_items" ALTER COLUMN "body_fa" DROP NOT NULL;