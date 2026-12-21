const { PrismaClient } = require('@prisma/client')

const prisma = new PrismaClient()

async function run() {
  try {
    console.log("Running database migration...")
    
    // Add columns if they do not exist
    await prisma.$executeRawUnsafe(`
      ALTER TABLE public.shared_calendars 
      ADD COLUMN IF NOT EXISTS calendar_type TEXT DEFAULT 'collaborative';
    `)
    
    // Add check constraint for calendar_type if not exists
    try {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE public.shared_calendars 
        ADD CONSTRAINT check_calendar_type 
        CHECK (calendar_type IN ('personal', 'collaborative', 'work'));
      `)
    } catch (e) {
      // Constraint might already exist
      console.log("Check constraint check_calendar_type could not be added (it might already exist).")
    }

    await prisma.$executeRawUnsafe(`
      ALTER TABLE public.shared_calendars 
      ADD COLUMN IF NOT EXISTS default_member_visibility BOOLEAN DEFAULT false;
    `)

    await prisma.$executeRawUnsafe(`
      ALTER TABLE public.shared_calendar_members 
      ADD COLUMN IF NOT EXISTS can_view_owner_calendar BOOLEAN DEFAULT false;
    `)

    console.log("Migration completed successfully!")
  } catch (e) {
    console.error("Migration failed:", e)
  } finally {
    await prisma.$disconnect()
  }
}

run()
