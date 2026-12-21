import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient({
  datasourceUrl: process.env.DATABASE_URL
})

export async function testPrismaConnection() {
  try {
    // Test both Event and UserEvent tables
    const [eventsCount, userEventsCount] = await Promise.all([
      prisma.events.count(),
      prisma.user_events.count()
    ])
    
    console.log('Successfully connected to database!')
    console.log(`Number of events: ${eventsCount}`)
    console.log(`Number of user events: ${userEventsCount}`)
    return true
  } catch (error) {
    console.error('Error connecting to database:', error)
    return false
  } finally {
    await prisma.$disconnect()
  }
}

testPrismaConnection()