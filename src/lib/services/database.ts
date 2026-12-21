import { PrismaClient } from '@prisma/client';
import { SupabaseClient } from '@supabase/supabase-js';

const prisma = new PrismaClient();

export interface CreateUserEventParams {
  user_id: string;
  title: string;
  description?: string;
  start_time: Date;
  end_time: Date;
  status: string;
  location?: string;
  is_recurring?: boolean;
  recurrence_rule?: string;
  parent_event_id?: string;
  reminder_time?: Date;
  color?: string;
  tags?: string[];
}

export class DatabaseService {
  constructor(private supabaseClient: SupabaseClient) {}

  async createEvent(params: CreateUserEventParams) {
    const {
      user_id,
      title,
      description,
      start_time,
      end_time,
      status,
      location,
      is_recurring,
      recurrence_rule,
      parent_event_id,
      reminder_time,
      color,
      tags,
    } = params;

    try {
      return await prisma.$transaction(async (tx) => {
        // Create the event
        const event = await tx.userEvents.create({
          data: {
            user_id,
            title,
            description: description || '',
            start_time,
            end_time,
            status: status || 'scheduled',
            location: location || '',
            is_recurring: is_recurring || false,
            recurrence_rule,
            parent_event_id,
            reminder_time,
            color,
          },
        });

        // Handle tags
        if (tags && tags.length > 0) {
          // Create tags in bulk
          await tx.eventTags.createMany({
            data: tags.map(tagName => ({
              name: tagName
            })),
            skipDuplicates: true
          });

          // Get created tag IDs
          const createdTags = await tx.eventTags.findMany({
            where: {
              name: {
                in: tags
              }
            },
            select: {
              id: true
            }
          });

          // Create tag relations in bulk
          await tx.eventTagRelations.createMany({
            data: createdTags.map(tag => ({
              event_id: event.id,
              tag_id: tag.id
            }))
          });
        }

        return event;
      });
    } catch (error) {
      console.error('Error creating event:', error);
      throw new Error('Failed to create event');
    }
  }

  async updateEvent(
    eventId: string,
    userId: string,
    updates: Partial<CreateUserEventParams>
  ) {
    try {
      return await prisma.$transaction(async (tx) => {
        const event = await tx.userEvents.findFirst({
          where: {
            id: eventId,
            user_id: userId,
          },
        });

        if (!event) {
          throw new Error('Event not found or unauthorized');
        }

        // Update the event
        const updatedEvent = await tx.userEvents.update({
          where: { id: eventId },
          data: {
            title: updates.title,
            description: updates.description,
            start_time: updates.start_time,
            end_time: updates.end_time,
            status: updates.status,
            location: updates.location,
            is_recurring: updates.is_recurring,
            recurrence_rule: updates.recurrence_rule,
            parent_event_id: updates.parent_event_id,
            reminder_time: updates.reminder_time,
            color: updates.color,
          },
          include: {
            tags: {
              include: {
                tag: true
              }
            }
          }
        });

        // Update tags if provided
        if (updates.tags) {
          // Remove existing tag relations
          await tx.eventTagRelations.deleteMany({
            where: {
              event_id: eventId
            }
          });

          // Create new tags in bulk
          await tx.eventTags.createMany({
            data: updates.tags.map(tagName => ({
              name: tagName
            })),
            skipDuplicates: true
          });

          // Get tag IDs
          const tags = await tx.eventTags.findMany({
            where: {
              name: {
                in: updates.tags
              }
            },
            select: {
              id: true
            }
          });

          // Create new relations in bulk
          await tx.eventTagRelations.createMany({
            data: tags.map(tag => ({
              event_id: eventId,
              tag_id: tag.id
            }))
          });
        }

        return updatedEvent;
      });
    } catch (error) {
      console.error('Error updating event:', error);
      throw new Error('Failed to update event');
    }
  }

  async deleteEvent(eventId: string, userId: string): Promise<void> {
    try {
      await prisma.userEvents.deleteMany({
        where: {
          id: eventId,
          user_id: userId,
        },
      });
    } catch (error) {
      console.error('Error deleting event:', error);
      throw new Error('Failed to delete event');
    }
  }

  async getEvents(userId: string, startDate: Date, endDate: Date) {
    try {
      return await prisma.userEvents.findMany({
        where: {
          user_id: userId,
          OR: [
            {
              start_time: {
                gte: startDate,
                lte: endDate,
              },
            },
            {
              end_time: {
                gte: startDate,
                lte: endDate,
              },
            },
          ],
        },
        include: {
          tags: {
            include: {
              tag: true
            }
          }
        },
      });
    } catch (error) {
      console.error('Error fetching events:', error);
      throw new Error('Failed to fetch events');
    }
  }

  async getUserPreferences(userId: string) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          preferences: true
        }
      });

      if (!user) {
        throw new Error('User not found');
      }

      return user.preferences;
    } catch (error) {
      console.error('Error fetching user preferences:', error);
      throw new Error('Failed to fetch user preferences');
    }
  }

  async updateUserPreferences(
    userId: string,
    preferences: Record<string, unknown>
  ) {
    try {
      return await prisma.user.update({
        where: { id: userId },
        data: {
          preferences
        },
        select: {
          preferences: true
        }
      });
    } catch (error) {
      console.error('Error updating user preferences:', error);
      throw new Error('Failed to update user preferences');
    }
  }
}
