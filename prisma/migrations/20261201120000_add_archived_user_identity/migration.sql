ALTER TABLE "User" ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE TABLE "ArchivedUserIdentity" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT,
  "employeeId" TEXT NOT NULL,
  "role" "Role" NOT NULL,
  "position" TEXT NOT NULL,
  "phone" TEXT,
  "avatarUrl" TEXT,
  "team" TEXT,
  "joinedDate" TEXT,
  "departmentId" TEXT,
  "archivedById" TEXT NOT NULL,
  "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "relatedData" JSONB NOT NULL,
  CONSTRAINT "ArchivedUserIdentity_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ArchivedUserIdentity_userId_key" ON "ArchivedUserIdentity"("userId");
CREATE INDEX "ArchivedUserIdentity_username_idx" ON "ArchivedUserIdentity"("username");
CREATE INDEX "ArchivedUserIdentity_employeeId_idx" ON "ArchivedUserIdentity"("employeeId");
