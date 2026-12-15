-- NULL keeps projected senders anonymous ("Player N") for existing and new games.
ALTER TABLE "Game" ADD COLUMN "chatProjectionNamesAfterSequence" INTEGER;
