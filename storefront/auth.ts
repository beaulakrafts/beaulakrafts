import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { findActiveAdminUserId } from "./src/lib/admin-auth";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],
  session: {
    strategy: "jwt",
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
      }

      return token;
    },
  },
});
