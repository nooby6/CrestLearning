-- Exams and CATs: questions, who sits them, attempts, answers, uploaded scripts.
CREATE TYPE "AssessmentKind" AS ENUM ('EXAM', 'CAT');
CREATE TYPE "AssessmentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CLOSED');
CREATE TYPE "AnswerMode" AS ENUM ('ONLINE', 'UPLOAD');
CREATE TYPE "QuestionType" AS ENUM ('MCQ', 'NUMERIC', 'SHORT', 'LONG');
CREATE TYPE "AttemptStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'MARKING', 'MARKED', 'TEACHER_APPROVED', 'RELEASED');
CREATE TYPE "AiJobStatus" AS ENUM ('NONE', 'QUEUED', 'RUNNING', 'DONE', 'FAILED');

CREATE TABLE "Assessment" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "AssessmentKind" NOT NULL DEFAULT 'CAT',
    "teacherId" TEXT NOT NULL,
    "subjectId" INTEGER NOT NULL,
    "levelId" INTEGER,
    "groupId" INTEGER,
    "instructions" TEXT,
    "answerMode" "AnswerMode" NOT NULL DEFAULT 'ONLINE',
    "durationMinutes" INTEGER,
    "opensAt" TIMESTAMP(3),
    "closesAt" TIMESTAMP(3),
    "status" "AssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "paperFileId" TEXT,
    "markSchemeFileId" TEXT,
    "importStatus" "AiJobStatus" NOT NULL DEFAULT 'NONE',
    "importError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Assessment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Assessment_teacherId_status_idx" ON "Assessment"("teacherId", "status");
CREATE INDEX "Assessment_status_closesAt_idx" ON "Assessment"("status", "closesAt");
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_levelId_fkey" FOREIGN KEY ("levelId") REFERENCES "Level"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "TeachingGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_paperFileId_fkey" FOREIGN KEY ("paperFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_markSchemeFileId_fkey" FOREIGN KEY ("markSchemeFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "AssessmentQuestion" (
    "id" SERIAL NOT NULL,
    "assessmentId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "type" "QuestionType" NOT NULL,
    "prompt" TEXT NOT NULL,
    "options" JSONB,
    "answer" TEXT,
    "tolerance" DOUBLE PRECISION,
    "markScheme" TEXT,
    "marks" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "AssessmentQuestion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AssessmentQuestion_assessmentId_position_idx" ON "AssessmentQuestion"("assessmentId", "position");
ALTER TABLE "AssessmentQuestion" ADD CONSTRAINT "AssessmentQuestion_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AssessmentTarget" (
    "assessmentId" INTEGER NOT NULL,
    "studentId" TEXT NOT NULL,
    CONSTRAINT "AssessmentTarget_pkey" PRIMARY KEY ("assessmentId", "studentId")
);
ALTER TABLE "AssessmentTarget" ADD CONSTRAINT "AssessmentTarget_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AssessmentTarget" ADD CONSTRAINT "AssessmentTarget_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AssessmentAttempt" (
    "id" SERIAL NOT NULL,
    "assessmentId" INTEGER NOT NULL,
    "studentId" TEXT NOT NULL,
    "status" "AttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadlineAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "score" DOUBLE PRECISION,
    "maxScore" INTEGER NOT NULL DEFAULT 0,
    "aiStatus" "AiJobStatus" NOT NULL DEFAULT 'NONE',
    "aiError" TEXT,
    "aiStartedAt" TIMESTAMP(3),
    "teacherComment" TEXT,
    "teacherApprovedAt" TIMESTAMP(3),
    "teacherApprovedById" TEXT,
    "officeNote" TEXT,
    "releasedAt" TIMESTAMP(3),
    "releasedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AssessmentAttempt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AssessmentAttempt_assessmentId_studentId_key" ON "AssessmentAttempt"("assessmentId", "studentId");
CREATE INDEX "AssessmentAttempt_status_idx" ON "AssessmentAttempt"("status");
CREATE INDEX "AssessmentAttempt_aiStatus_idx" ON "AssessmentAttempt"("aiStatus");
ALTER TABLE "AssessmentAttempt" ADD CONSTRAINT "AssessmentAttempt_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AssessmentAttempt" ADD CONSTRAINT "AssessmentAttempt_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AssessmentAttempt" ADD CONSTRAINT "AssessmentAttempt_teacherApprovedById_fkey" FOREIGN KEY ("teacherApprovedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AssessmentAttempt" ADD CONSTRAINT "AssessmentAttempt_releasedById_fkey" FOREIGN KEY ("releasedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "AttemptAnswer" (
    "id" SERIAL NOT NULL,
    "attemptId" INTEGER NOT NULL,
    "questionId" INTEGER NOT NULL,
    "response" TEXT,
    "transcript" TEXT,
    "autoScore" DOUBLE PRECISION,
    "aiScore" DOUBLE PRECISION,
    "aiReason" TEXT,
    "aiConfidence" TEXT,
    "finalScore" DOUBLE PRECISION,
    "feedback" TEXT,
    CONSTRAINT "AttemptAnswer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AttemptAnswer_attemptId_questionId_key" ON "AttemptAnswer"("attemptId", "questionId");
ALTER TABLE "AttemptAnswer" ADD CONSTRAINT "AttemptAnswer_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "AssessmentAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttemptAnswer" ADD CONSTRAINT "AttemptAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "AssessmentQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AttemptFile" (
    "id" SERIAL NOT NULL,
    "attemptId" INTEGER NOT NULL,
    "fileId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AttemptFile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AttemptFile_attemptId_fileId_key" ON "AttemptFile"("attemptId", "fileId");
ALTER TABLE "AttemptFile" ADD CONSTRAINT "AttemptFile_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "AssessmentAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttemptFile" ADD CONSTRAINT "AttemptFile_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
