-- NULL keeps projection off for both existing and new games.
ALTER TABLE "Game" ADD COLUMN "chatProjectionAfterSequence" INTEGER;
