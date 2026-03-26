import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;

export function hashPassword(password: string, rounds = SALT_ROUNDS) {
  return bcrypt.hashSync(password, rounds);
}

export function checkPassword(password: string, passwordHash: string) {
  return bcrypt.compareSync(password, passwordHash);
}

export function needsRehash(passwordHash: string) {
  try {
    return bcrypt.getRounds(passwordHash) < SALT_ROUNDS;
  } catch {
    return true;
  }
}
