// Scopes the bank's agent understands. The authorization server issues them;
// the agent checks them.

export const READ_ACCOUNTS = "accounts:read";
export const WRITE_PAYMENTS = "payments:write";

export const BANK_SCOPES = [READ_ACCOUNTS, WRITE_PAYMENTS] as const;

export const SCOPE_DESCRIPTIONS = new Map<string, string>([
  ["openid", "Know who you are"],
  ["profile", "See your name"],
  ["email", "See your email address"],
  ["offline_access", "Stay signed in"],
  [READ_ACCOUNTS, "See your accounts and balances"],
  [WRITE_PAYMENTS, "Send payments from your accounts"],
]);
