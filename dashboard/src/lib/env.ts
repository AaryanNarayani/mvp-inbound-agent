export function sessionSecret(): string {
  const s = process.env.DASHBOARD_SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("DASHBOARD_SESSION_SECRET must be set (16+ chars); see .env.example");
  return s;
}

export function dashboardPassword(): string | undefined {
  return process.env.DASHBOARD_PASSWORD;
}
