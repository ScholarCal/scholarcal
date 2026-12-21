export interface Event {
  id: number;
  title: string;
  date: Date;
  time: string;
  type: string;
  location?: string;
  description?: string;
  reminder?: boolean;
  tags?: string[];
  recurrence?: {
    frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
    interval: number;
    endDate?: Date;
  };
}

export interface ChatMessage {
  role: "assistant" | "user";
  content: string;
}