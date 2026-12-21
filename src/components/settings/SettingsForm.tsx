import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccountSettings } from "@/components/settings/AccountSettings";
import { GeneralSettings } from "@/components/settings/GeneralSettings";
import { NotificationSettings } from "@/components/settings/NotificationSettings";
import type { Settings } from "@/types/settings";

interface SettingsFormProps {
  settings: Settings;
  onUpdate: (settings: Partial<Settings>) => void;
}

export function SettingsForm({ settings, onUpdate }: SettingsFormProps) {
  return (
    <Tabs defaultValue="general" className="space-y-6">
      <TabsList>
        <TabsTrigger value="general">General</TabsTrigger>
        <TabsTrigger value="account">Account</TabsTrigger>
        <TabsTrigger value="notifications">Notifications</TabsTrigger>
      </TabsList>

      <TabsContent value="general">
        <GeneralSettings settings={settings} onUpdate={onUpdate} />
      </TabsContent>

      <TabsContent value="account">
        <AccountSettings settings={settings} onUpdate={onUpdate} />
      </TabsContent>

      <TabsContent value="notifications">
        <NotificationSettings settings={settings} onUpdate={onUpdate} />
      </TabsContent>
    </Tabs>
  );
}