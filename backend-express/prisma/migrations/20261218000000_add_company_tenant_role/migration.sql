-- Add ROLE-COMPANY-TENANT to iam_role_code enum for multi-company holding/tenant administration
ALTER TYPE "iam_role_code" ADD VALUE IF NOT EXISTS 'ROLE-COMPANY-TENANT';
