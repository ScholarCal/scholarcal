import { Bot, Send } from "lucide-react";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import type { ChatMessage } from "../../../types/calendar";

interface ChatInterfaceProps {
  chatHistory: ChatMessage[];
  message: string;
  onMessageChange: (message: string) => void;
  onSendMessage: () => void;
}

export function ChatInterface({ 
  chatHistory, 
  message, 
  onMessageChange, 
  onSendMessage 
}: ChatInterfaceProps) {
  return (
    <Card>
      <ResizablePanelGroup
        direction="vertical"
        className="min-h-[300px] rounded-lg"
      >
        <ResizablePanel defaultSize={15} minSize={5}>
          <div className="h-4 w-full cursor-ns-resize" />
        </ResizablePanel>
        <ResizableHandle withHandle className="bg-border" />
        <ResizablePanel defaultSize={85}>
          <div className="flex flex-col h-full">
            <ScrollArea className="flex-1 pr-4 p-4">
              <div className="space-y-4">
                {chatHistory.map((chat, index) => (
                  <div
                    key={index}
                    className={`flex items-start gap-2 ${
                      chat.role === "assistant" ? "flex-row" : "flex-row-reverse"
                    }`}
                  >
                    {chat.role === "assistant" && (
                      <Bot className="h-6 w-6 text-primary" />
                    )}
                    <div
                      className={`rounded-lg p-3 max-w-[80%] ${
                        chat.role === "assistant"
                          ? "bg-muted"
                          : "bg-primary text-primary-foreground ml-auto"
                      }`}
                    >
                      {chat.content}
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>
            <div className="flex gap-2 p-4 border-t">
              <Input
                placeholder="Type your message..."
                value={message}
                onChange={(e) => onMessageChange(e.target.value)}
                onKeyPress={(e) => e.key === "Enter" && onSendMessage()}
                className="flex-1"
              />
              <Button onClick={onSendMessage}>
                <Send className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </Card>
  );
}