import { createHash, randomBytes } from 'crypto';
import { config } from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';

// Load environment variables
config();

function generateApiKey(): string {
  // Generate 32 random bytes and convert to hex
  const randomString = randomBytes(32).toString('hex');
  
  // Create SHA-256 hash
  const hash = createHash('sha256')
    .update(randomString)
    .digest('hex');
  
  // Take first 32 characters for a shorter, but still secure key
  return hash.slice(0, 32);
}

function updateEnvFile(newApiKey: string) {
  const envPath = path.join(process.cwd(), '.env.local');
  let envContent = '';

  // Read existing .env.local file if it exists
  try {
    envContent = fs.readFileSync(envPath, 'utf8');
  } catch (error) {
    // File doesn't exist, start with empty content
  }

  // Replace or add CALENDAR_API_KEY
  const lines = envContent.split('\n');
  const keyExists = lines.some((line, index) => {
    if (line.startsWith('CALENDAR_API_KEY=')) {
      lines[index] = `CALENDAR_API_KEY=${newApiKey}`;
      return true;
    }
    return false;
  });

  if (!keyExists) {
    lines.push(`CALENDAR_API_KEY=${newApiKey}`);
  }

  // Write back to .env.local
  fs.writeFileSync(envPath, lines.join('\n'));
}

// Generate and update API key
const newApiKey = generateApiKey();
updateEnvFile(newApiKey);

console.log('\x1b[32m%s\x1b[0m', 'New API Key generated successfully!');
console.log('\x1b[33m%s\x1b[0m', 'API Key:', newApiKey);
console.log('\x1b[36m%s\x1b[0m', 'The key has been saved to .env.local');
console.log('\x1b[35m%s\x1b[0m', '\nTo use this key in API requests:');
console.log('\x1b[37m%s\x1b[0m', `Authorization: Bearer ${newApiKey}`); 