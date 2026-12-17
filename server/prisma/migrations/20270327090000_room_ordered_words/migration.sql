-- AlterEnum: the Headquarters room's ordered words (first direction, second direction ...; my teaching for tonight / Part 1, Part 2 ...).
ALTER TYPE "GatheringWordKind" ADD VALUE 'DIRECTION';
ALTER TYPE "GatheringWordKind" ADD VALUE 'TEACHING';
