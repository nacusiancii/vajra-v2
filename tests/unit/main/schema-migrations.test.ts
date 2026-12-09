/**
 * Hard invariant (ADR-0013): upgrading the app never wipes a released database.
 * A schema bump must ship with its migration; this fails CI before a release does.
 */
import { describe, it, expect } from 'vitest'
import {
  OLDEST_RELEASED_SCHEMA,
  SCHEMA_VERSION,
  missingMigrations
} from '../../../src/main/schema-migrations'

describe('schema migrations', () => {
  it('has a migration for every step since the first release', () => {
    expect(missingMigrations()).toEqual([])
  })

  it('keeps the released floor at v1.0.0’s schema (moving it up would wipe shops)', () => {
    expect(OLDEST_RELEASED_SCHEMA).toBe(7)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(OLDEST_RELEASED_SCHEMA)
  })
})
