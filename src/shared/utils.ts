// Utility function to log messages from agents
export function logMessage(agentName: string, message: string) {
  console.log(`[${agentName}] ${message}`);
}

// Add more shared functions as needed

// Example: Function to format dates consistently
export function formatDate(date: Date): string {
  return date.toISOString();
}

// Example: Function to validate user input
export function validateInput(input: any): boolean {
  // Implement validation logic
  return true;
}
