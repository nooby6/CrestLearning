-- A student's place in a group class is its own record, alongside any 1:1 lessons in the same subject
-- with the same teacher. So "one record per teacher, student and subject" applies to 1:1 records only,
-- and each student has at most one record per group.
DROP INDEX IF EXISTS "Enrollment_teacherId_studentId_subjectId_key";
CREATE INDEX IF NOT EXISTS "Enrollment_teacherId_studentId_subjectId_idx" ON "Enrollment"("teacherId", "studentId", "subjectId");
CREATE UNIQUE INDEX "Enrollment_one_to_one_key" ON "Enrollment"("teacherId", "studentId", "subjectId") WHERE "groupId" IS NULL;
CREATE UNIQUE INDEX "Enrollment_group_member_key" ON "Enrollment"("groupId", "studentId") WHERE "groupId" IS NOT NULL;
