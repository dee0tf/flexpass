import { NextResponse } from 'next/server';
import { createClient } from "@supabase/supabase-js";
import { sendEmail } from '@/lib/email';
import { friendlyError } from '@/lib/friendlyError';
import { welcomeEmailHtml, WELCOME_SUBJECT } from '@/lib/welcomeEmail';


// Use Service Role to insert even if public (extra safety) or just use Anon
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseAnonKey);

export async function POST(request: Request) {
    try {
        const { email } = await request.json();

        if (!email) {
            return NextResponse.json({ error: "Email is required" }, { status: 400 });
        }
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return NextResponse.json({ error: "Invalid email address" }, { status: 400 });
        }

        // 1. Save to Database
        const { error: dbError } = await supabase
            .from("newsletter_subscribers")
            .insert([{ email }]);

        if (dbError) {
            // Check for duplicate email (likely error code 23505)
            if (dbError.code === "23505") {
                return NextResponse.json({ message: "You are already subscribed!" }, { status: 200 });
            }
            throw dbError;
        }

        // 2. Send the shared welcome email
        await sendEmail({
            from: 'FlexPass <hello@flexpasshq.com>',
            to: [email],
            subject: WELCOME_SUBJECT,
            html: welcomeEmailHtml(email),
        });

        return NextResponse.json({ message: "Subscribed successfully! Check your inbox." });
    } catch (error: any) {
        console.error('[subscribe]', error);
        return NextResponse.json({ error: friendlyError(error) }, { status: 500 });
    }
}
