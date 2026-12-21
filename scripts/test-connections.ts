import { testPrismaConnection } from '../lib/test-db'
import { testSupabaseConnection } from '../lib/test-supabase'

async function testAllConnections() {
  console.log('Testing all connections...\n')
  
  console.log('1. Testing Prisma/Database connection:')
  const dbConnected = await testPrismaConnection()
  
  console.log('\n2. Testing Supabase connection:')
  const supabaseConnected = await testSupabaseConnection()
  
  console.log('\nConnection Summary:')
  console.log('------------------')
  console.log(`Database: ${dbConnected ? '✅ Connected' : '❌ Failed'}`)
  console.log(`Supabase: ${supabaseConnected ? '✅ Connected' : '❌ Failed'}`)
}

testAllConnections()