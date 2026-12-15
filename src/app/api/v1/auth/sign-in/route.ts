import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createSession,
  revokeSession,
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_DURATION_SECONDS,
} from "@/lib/auth/session";
import { findAccountForSignIn } from "@/lib/auth/accounts";
import { roleHome } from "@/lib/auth/authorization";
import { isValidBcryptPassword, signInSchema } from "@/lib/auth/validation";

const DUMMY_PASSWORD_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKxGhu5u5X9i9g/8V3.l.eW2e1fH2m1.eG2yS";

export async function POST(request: Request) {
  const parsed = signInSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isValidBcryptPassword(parsed.data.password)) {
    return NextResponse.json(
      { error: "invalid_credentials" },
      { status: 401 },
    );
  }

  const account = await findAccountForSignIn(parsed.data.email);
  const passwordValid = await bcrypt.compare(
    parsed.data.password,
    account?.passwordHash ?? DUMMY_PASSWORD_HASH,
  );
  if (!account || !passwordValid) {
    return NextResponse.json(
      { error: "invalid_credentials" },
      { status: 401 },
    );
  }

  const cookieStore = await cookies();
  await revokeSession(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  await revokeSession(cookieStore.get(LEGACY_SESSION_COOKIE_NAME)?.value);
  cookieStore.delete(LEGACY_SESSION_COOKIE_NAME);
  const token = await createSession(account.id);

  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DURATION_SECONDS,
  });

  return NextResponse.json({
    user: {
      id: account.id,
      email: account.email,
      role: account.role,
    },
    redirectTo: roleHome(account.role),
  });
}
