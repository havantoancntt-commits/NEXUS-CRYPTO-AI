-- Migration 005: Single Active Admin & Atomic Guard Constraints
-- Single Source of Truth synced with db/migrationsManifest.ts (005_single_active_admin_and_atomic_guards)

CREATE UNIQUE INDEX IF NOT EXISTS idx_nexus_users_single_active_admin
  ON nexus_users ((1))
  WHERE role = 'ADMIN' AND is_active = TRUE;
