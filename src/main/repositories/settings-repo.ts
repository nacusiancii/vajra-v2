import crypto from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { DEFAULT_SETTINGS, type AppSettings, type LoadingChargeRules } from '../../domain/settings'
import type { SetDeletePasswordInput } from '../../shared/api'

const KEY = 'app'
const DELETE_PASSWORD_KEY = 'delete_password'
const SCRYPT_PREFIX = 'scrypt'
const SCRYPT_KEY_LEN = 64

/**
 * Single-row settings store keyed by 'app', plus a separate hashed 'delete_password'
 * row that never leaves the main process. Holds Printerless Mode (ADR-0008),
 * weight-breakpoint Loading Charge rules, and the configurable Bag Types (CONTEXT.md).
 */
export class SettingsRepo {
  constructor(private db: Database) {}

  get(): AppSettings {
    return this.read()
  }

  update(settings: AppSettings): AppSettings {
    const next: AppSettings = {
      ...settings,
      loadingCharge: normalizeLoadingCharge(settings.loadingCharge)
    }
    this.db
      .prepare(
        `INSERT INTO setting (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(KEY, JSON.stringify(next))
    return this.get()
  }

  hasDeletePassword(): boolean {
    return this.readDeletePasswordHash() !== null
  }

  /** Gate destructive Delete actions in the main process (ADR-0002 / ADR-0007). */
  requireDeletePassword(password: string): void {
    const stored = this.readDeletePasswordHash()
    if (!stored) {
      throw new Error('Set a delete password in Settings before deleting entries.')
    }
    if (!verifyDeletePasswordHash(password, stored)) {
      throw new Error('Incorrect delete password.')
    }
  }

  setDeletePassword(input: SetDeletePasswordInput): void {
    const stored = this.readDeletePasswordHash()
    if (stored && !verifyDeletePasswordHash(input.currentPassword ?? '', stored)) {
      throw new Error('Current delete password is incorrect.')
    }
    const hashed = hashDeletePassword(input.newPassword)
    this.db
      .prepare(
        `INSERT INTO setting (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(DELETE_PASSWORD_KEY, hashed)
  }

  private readDeletePasswordHash(): string | null {
    const row = this.db
      .prepare(`SELECT value FROM setting WHERE key = ?`)
      .get(DELETE_PASSWORD_KEY) as { value: string } | undefined
    return row && row.value.startsWith(`${SCRYPT_PREFIX}:`) ? row.value : null
  }

  private read(): AppSettings {
    const row = this.db.prepare(`SELECT value FROM setting WHERE key = ?`).get(KEY) as
      | { value: string }
      | undefined
    if (!row) return { ...DEFAULT_SETTINGS }
    try {
      // `printerlessMode` was force-locked on (#22); drop it so the new `printerless`
      // default (off) applies instead of a value nobody chose.
      const { printerlessMode: _forcedOn, ...saved } = JSON.parse(
        row.value
      ) as Partial<AppSettings> & {
        printerlessMode?: boolean
      }
      return { ...DEFAULT_SETTINGS, ...saved }
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }
}

/** Hash a non-empty delete password with a random salt (never stored in plaintext). */
export function hashDeletePassword(password: string): string {
  if (typeof password !== 'string' || password.trim().length === 0) {
    throw new Error('Enter a delete password.')
  }
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN).toString('hex')
  return `${SCRYPT_PREFIX}:${salt}:${derived}`
}

/** Constant-time verification of a candidate delete password against a stored hash. */
export function verifyDeletePasswordHash(password: string, stored: string): boolean {
  if (typeof password !== 'string' || password.length === 0) return false
  const parts = stored.split(':')
  if (parts.length !== 3 || parts[0] !== SCRYPT_PREFIX) return false
  const [, salt, hashHex] = parts
  if (!salt || !hashHex || hashHex.length !== SCRYPT_KEY_LEN * 2) return false
  const expected = Buffer.from(hashHex, 'hex')
  if (expected.length !== SCRYPT_KEY_LEN) return false
  const actual = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN)
  return crypto.timingSafeEqual(actual, expected)
}

/**
 * Validate Loading Charge breakpoints and store them sorted ascending by upToKg.
 * - upToKg: positive and unique
 * - chargePaise / aboveLastPaise: integer paise ≥ 0
 */
export function normalizeLoadingCharge(rules: LoadingChargeRules): LoadingChargeRules {
  if (!Number.isInteger(rules.aboveLastPaise) || rules.aboveLastPaise < 0) {
    throw new Error('aboveLastPaise must be an integer ≥ 0')
  }
  const seen = new Set<number>()
  for (const bp of rules.breakpoints) {
    if (!(typeof bp.upToKg === 'number' && bp.upToKg > 0)) {
      throw new Error('Breakpoint upToKg must be positive')
    }
    if (seen.has(bp.upToKg)) {
      throw new Error(`Duplicate breakpoint upToKg: ${bp.upToKg}`)
    }
    seen.add(bp.upToKg)
    if (!Number.isInteger(bp.chargePaise) || bp.chargePaise < 0) {
      throw new Error('Breakpoint chargePaise must be an integer ≥ 0')
    }
  }
  const breakpoints = [...rules.breakpoints].sort((a, b) => a.upToKg - b.upToKg)
  return { breakpoints, aboveLastPaise: rules.aboveLastPaise }
}
