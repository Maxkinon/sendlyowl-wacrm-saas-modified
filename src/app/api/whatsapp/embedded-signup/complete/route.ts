import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/**
 * POST /api/whatsapp/embedded-signup/complete
 * 
 * Completes the Embedded Signup flow by exchanging the short-lived token
 * for phone number and WABA details.
 * 
 * This endpoint is called after the user completes Facebook's Embedded Signup dialog.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Get the user's profile to get account_id
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('id', user.id)
      .single();

    if (!profile?.account_id) {
      return NextResponse.json(
        { error: 'Profile or account not found' },
        { status: 404 }
      );
    }

    const body = await request.json();
    const { code, mode } = body;
    let access_token: string | undefined = body.access_token;

    if (!access_token && code) {
      // Exchange the Embedded Signup code for a business token.
      const appId = process.env.NEXT_PUBLIC_FACEBOOK_APP_ID || process.env.META_APP_ID;
      const appSecret = process.env.META_APP_SECRET;
      if (!appId || !appSecret) {
        return NextResponse.json(
          { error: 'Server is missing META_APP_ID / META_APP_SECRET' },
          { status: 500 }
        );
      }
      const tokenRes = await fetch(
        `https://graph.facebook.com/v21.0/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(code)}`
      );
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        return NextResponse.json(
          { error: 'Failed to exchange code for access token', details: tokenData },
          { status: 400 }
        );
      }
      access_token = tokenData.access_token;
    }

    if (!access_token) {
      return NextResponse.json(
        { error: 'Authorization code is required' },
        { status: 400 }
      );
    }

    const finish = async (wabaId: string, phoneNumberId: string) => {
      if (mode === 'coexistence') {
        // Enable Business App sync via SMB API
        try {
          const syncEnableRes = await fetch(
            `https://graph.facebook.com/v21.0/${phoneNumberId}/smb_app_data`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ access_token, sync_enabled: true }),
            }
          );
          if (!syncEnableRes.ok) {
            console.warn('Failed to enable Business App sync:', await syncEnableRes.text());
          }
        } catch (err) {
          console.error('Error enabling Business App sync:', err);
        }
      }

      return NextResponse.json({
        phone_number_id: phoneNumberId,
        waba_id: wabaId,
        access_token,
        mode,
      });
    };

    if (body.waba_id && body.phone_number_id) {
      return finish(String(body.waba_id), String(body.phone_number_id));
    }

    // Step 1: Get the user's business accounts
    const businessAccountsRes = await fetch(
      `https://graph.facebook.com/v21.0/me/businesses?access_token=${access_token}`
    );

    if (!businessAccountsRes.ok) {
      const error = await businessAccountsRes.json();
      return NextResponse.json(
        {
          error: 'Failed to fetch business accounts from Facebook',
          details: error,
        },
        { status: businessAccountsRes.status }
      );
    }

    const businessData = await businessAccountsRes.json();
    
    if (!businessData.data || businessData.data.length === 0) {
      return NextResponse.json(
        { error: 'No business accounts found' },
        { status: 404 }
      );
    }

    // Use the first business account (in production, you'd let user choose)
    const businessId = businessData.data[0].id;

    // Step 2: Get WhatsApp Business Accounts for this business
    const wabaRes = await fetch(
      `https://graph.facebook.com/v21.0/${businessId}/owned_whatsapp_business_accounts?access_token=${access_token}`
    );

    if (!wabaRes.ok) {
      const error = await wabaRes.json();
      return NextResponse.json(
        {
          error: 'Failed to fetch WhatsApp Business Accounts',
          details: error,
        },
        { status: wabaRes.status }
      );
    }

    const wabaData = await wabaRes.json();

    if (!wabaData.data || wabaData.data.length === 0) {
      return NextResponse.json(
        { error: 'No WhatsApp Business Accounts found' },
        { status: 404 }
      );
    }

    // Use the first WABA (in production, you'd let user choose)
    const wabaId = wabaData.data[0].id;

    // Step 3: Get phone numbers for this WABA
    const phonesRes = await fetch(
      `https://graph.facebook.com/v21.0/${wabaId}/phone_numbers?access_token=${access_token}`
    );

    if (!phonesRes.ok) {
      const error = await phonesRes.json();
      return NextResponse.json(
        {
          error: 'Failed to fetch phone numbers',
          details: error,
        },
        { status: phonesRes.status }
      );
    }

    const phonesData = await phonesRes.json();

    if (!phonesData.data || phonesData.data.length === 0) {
      return NextResponse.json(
        { error: 'No phone numbers found for this WABA' },
        { status: 404 }
      );
    }

    // Use the first phone number (in production, you'd let user choose)
    const phoneNumberId = phonesData.data[0].id;

    return finish(wabaId, phoneNumberId);
  } catch (error) {
    console.error('Embedded Signup complete error:', error);
    return NextResponse.json(
      {
        error: 'Failed to complete Embedded Signup',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
