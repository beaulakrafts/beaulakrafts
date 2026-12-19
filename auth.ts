import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { ADMIN_SESSION_SECONDS, findActiveAdminUserId, recordAdminLogin } from "./src/lib/admin-auth";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],
  // Netlify is not auto-detected by Auth.js; without this, deploy-preview hosts raise UntrustedHost.
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: ADMIN_SESSION_SECONDS,
  },
  callbacks: {
    async signIn({ account, profile }) {
  
  return (await findActiveAdminUserId(account, profile)) !== null;
},
    async jwt({ token, account, profile }) {
      if (account) {
        
        const adminUserId = await findActiveAdminUserId(account, profile);
        if (!adminUserId) {
          return null;
        }

        token.adminUserId = adminUserId;
        token.signedInAt = Date.now();
        await recordAdminLogin(adminUserId);
      }

      return token;
    },
  },
});
