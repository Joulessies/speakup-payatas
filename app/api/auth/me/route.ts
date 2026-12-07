import { NextResponse } from "next/server";
import { getSessionFromCookies } from "@/lib/api-session";

export async function GET() {
    const session = await getSessionFromCookies();
    if (!session) {
        return NextResponse.json({ authenticated: false }, { status: 401 });
    }
    return NextResponse.json({
        authenticated: true,
        role: session.role,
        username: session.username,
        ...(session.email ? { email: session.email } : {}),
        ...(session.id ? { id: session.id } : {}),
        exp: session.exp,
    });
}
