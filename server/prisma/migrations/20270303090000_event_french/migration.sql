-- Events in two languages: the French title and details, shown to French speakers.
ALTER TABLE "AssemblyEvent" ADD COLUMN "titleFr" TEXT, ADD COLUMN "descriptionFr" TEXT;
ALTER TABLE "EventSeries" ADD COLUMN "titleFr" TEXT, ADD COLUMN "descriptionFr" TEXT;
