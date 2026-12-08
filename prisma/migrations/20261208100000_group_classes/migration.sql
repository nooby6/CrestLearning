-- Group classes: one teacher, one subject, several students.
CREATE TABLE "TeachingGroup" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "subjectId" INTEGER NOT NULL,
    "curriculum" "Curriculum",
    "levelId" INTEGER,
    "studentRate" INTEGER NOT NULL DEFAULT 0,
    "teacherRate" INTEGER NOT NULL DEFAULT 0,
    "meetingUrl" TEXT,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TeachingGroup_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TeachingGroup_teacherId_status_idx" ON "TeachingGroup"("teacherId", "status");
ALTER TABLE "TeachingGroup" ADD CONSTRAINT "TeachingGroup_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TeachingGroup" ADD CONSTRAINT "TeachingGroup_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TeachingGroup" ADD CONSTRAINT "TeachingGroup_levelId_fkey" FOREIGN KEY ("levelId") REFERENCES "Level"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "GroupSlot" (
    "id" SERIAL NOT NULL,
    "groupId" INTEGER NOT NULL,
    "weekday" "Weekday" NOT NULL,
    "startTime" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "mode" "SessionMode" NOT NULL DEFAULT 'ONLINE',
    "room" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Nairobi',
    "validFrom" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" DATE,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GroupSlot_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GroupSlot_groupId_active_idx" ON "GroupSlot"("groupId", "active");
ALTER TABLE "GroupSlot" ADD CONSTRAINT "GroupSlot_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "TeachingGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Enrollment" ADD COLUMN "groupId" INTEGER;
CREATE INDEX "Enrollment_groupId_idx" ON "Enrollment"("groupId");
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "TeachingGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SessionInstance" ADD COLUMN "groupId" INTEGER, ADD COLUMN "groupSlotId" INTEGER;
CREATE UNIQUE INDEX "SessionInstance_groupSlotId_enrollmentId_startsAt_key" ON "SessionInstance"("groupSlotId", "enrollmentId", "startsAt");
CREATE INDEX "SessionInstance_groupId_startsAt_idx" ON "SessionInstance"("groupId", "startsAt");
ALTER TABLE "SessionInstance" ADD CONSTRAINT "SessionInstance_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "TeachingGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SessionInstance" ADD CONSTRAINT "SessionInstance_groupSlotId_fkey" FOREIGN KEY ("groupSlotId") REFERENCES "GroupSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
