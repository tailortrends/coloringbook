import { hashPassword } from "@/lib/crypto";

const password = process.argv[2];
if (!password || password.length < 10) {
  console.error('Usage: npm run admin:hash-password -- "YourStrongPassword10+Chars"');
  process.exit(1);
}

console.log(hashPassword(password));
