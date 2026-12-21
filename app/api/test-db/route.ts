import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    // Test database connection
    const userCount = await prisma.user.count();
    
    // Try to create a test user
    const testUser = await prisma.user.create({
      data: {
        id: 'test-user-' + Date.now()
      }
    });
    
    // Delete the test user
    await prisma.user.delete({
      where: {
        id: testUser.id
      }
    });
    
    return NextResponse.json({
      success: true,
      message: 'Database connection and schema verified',
      details: {
        userCount,
        testUserCreated: true,
        testUserDeleted: true
      }
    });
  } catch (error) {
    console.error('Database test error:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      errorDetails: error instanceof Error ? {
        name: error.name,
        message: error.message,
        stack: error.stack
      } : null
    }, { status: 500 });
  }
} 