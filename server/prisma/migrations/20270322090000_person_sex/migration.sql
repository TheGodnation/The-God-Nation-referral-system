-- Brother or sister, for the 3D avatar of someone without a photo.
CREATE TYPE "Sex" AS ENUM ('MALE', 'FEMALE');
ALTER TABLE "Person" ADD COLUMN "sex" "Sex";
