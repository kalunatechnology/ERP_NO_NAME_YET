-- Kebijakan cuti HR: kuota tahunan, batas hari berturut-turut, jenis cuti, dan detail cuti per pengajuan.
-- Idempotent: runtime (ensureLeaveTables) memakai DDL yang sama.
CREATE TABLE IF NOT EXISTS "hr_leave_setting" (
  "company_id" TEXT PRIMARY KEY,
  "tenant_id" TEXT,
  "annual_quota_days" INTEGER NOT NULL DEFAULT 12,
  "max_consecutive_days" INTEGER NOT NULL DEFAULT 5,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "hr_leave_type" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "deducts_quota" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "max_consecutive_days" INTEGER,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("company_id", "code")
);

CREATE TABLE IF NOT EXISTS "hr_leave_quota_override" (
  "company_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "quota_days" INTEGER NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("company_id", "user_id", "year")
);

CREATE TABLE IF NOT EXISTS "hr_leave_detail" (
  "request_id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "leave_type_code" TEXT NOT NULL,
  "leave_type_name" TEXT NOT NULL,
  "deducts_quota" BOOLEAN NOT NULL DEFAULT false,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  "working_days" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "hr_leave_detail_company_user_idx" ON "hr_leave_detail" ("company_id", "user_id");
