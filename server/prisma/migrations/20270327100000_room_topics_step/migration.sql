-- AlterEnum: the Headquarters room's "Prayer topics" step and the leader's call for prayer topics.
ALTER TYPE "RoomStep" ADD VALUE 'TOPICS';
ALTER TYPE "GatheringWordKind" ADD VALUE 'PRAYER_CALL';
