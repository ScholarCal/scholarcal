import { WalletAuth } from '@/components/crypto/WalletAuth'
import { SignInMethods } from './SignInMethods'
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { User, Globe, Moon, Shield, LogOut, Sun, Monitor } from "lucide-react";
import type { Settings } from "@/types/settings";
import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';
import { useAuth } from '@/providers/AuthProvider';

interface AccountSettingsProps {
  settings: Settings;
  onUpdate: (settings: Partial<Settings>) => void;
}

export function AccountSettings({ settings, onUpdate }: AccountSettingsProps) {
  const { theme, setTheme } = useTheme()
  const { signOut } = useAuth()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  // Ensure settings and nested objects exist before accessing properties
  const profile = settings?.profile || {
    name: "",
    email: "",
    language: "en"
  };

  const security = settings?.security || {
    twoFactorEnabled: false,
    lastPasswordChange: new Date().toISOString(),
    sessionTimeout: 30
  };

  const handleProfileUpdate = (updates: Partial<Settings['profile']>) => {
    onUpdate({
      profile: { ...profile, ...updates }
    });
  };

  const handleSecurityUpdate = (updates: Partial<Settings['security']>) => {
    onUpdate({
      security: { ...security, ...updates }
    });
  };

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <User className="h-5 w-5" /> Profile
        </h2>
        <div className="space-y-4">
          <SignInMethods />
          <WalletAuth link />
          <div className="space-y-2">
            <Label>Name</Label>
            <Input
              value={profile.name}
              onChange={(e) => handleProfileUpdate({ name: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              Shown on emails and invitations sent on your behalf (e.g. meeting proposals).
            </p>
          </div>
          <div className="space-y-2">
            <Label>Email</Label>
            <Input type="email" value={profile.email} disabled readOnly />
            <p className="text-xs text-muted-foreground">
              This is your sign-in email and can&apos;t be changed here.
            </p>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Globe className="h-5 w-5" /> Language & Region
        </h2>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Language</Label>
            <Select
              value={profile.language}
              onValueChange={(value) => handleProfileUpdate({ language: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="es">Español</SelectItem>
                <SelectItem value="fr">Français</SelectItem>
                <SelectItem value="de">Deutsch</SelectItem>
                <SelectItem value="it">Italiano</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Moon className="h-5 w-5" /> Theme
        </h2>

        <div className="space-y-4">
          {mounted && (
            <div className="flex items-center gap-1 rounded-md border p-1 w-fit">
              <Button
                type="button"
                size="sm"
                variant={theme === 'light' ? 'default' : 'ghost'}
                className="h-8 px-2"
                onClick={() => setTheme('light')}
              >
                <Sun className="h-3.5 w-3.5 mr-1" /> Light
              </Button>
              <Button
                type="button"
                size="sm"
                variant={theme === 'dark' ? 'default' : 'ghost'}
                className="h-8 px-2"
                onClick={() => setTheme('dark')}
              >
                <Moon className="h-3.5 w-3.5 mr-1" /> Dark
              </Button>
              <Button
                type="button"
                size="sm"
                variant={theme === 'system' ? 'default' : 'ghost'}
                className="h-8 px-2"
                onClick={() => setTheme('system')}
              >
                <Monitor className="h-3.5 w-3.5 mr-1" /> System
              </Button>
            </div>
          )}

          {/* Colorblind skin option removed per product request */}
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Shield className="h-5 w-5" /> Security
        </h2>
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <Label>Two-Factor Authentication</Label>
              <p className="text-sm text-muted-foreground">
                Add an extra layer of security to your account
              </p>
            </div>
            <Switch
              checked={security.twoFactorEnabled}
              onCheckedChange={(checked) =>
                handleSecurityUpdate({ twoFactorEnabled: checked })
              }
            />
          </div>

          <Separator />

          <div className="space-y-2">
            <Label>Session Timeout</Label>
            <Select
              value={security.sessionTimeout.toString()}
              onValueChange={(value) =>
                handleSecurityUpdate({ sessionTimeout: parseInt(value) })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="15">15 minutes</SelectItem>
                <SelectItem value="30">30 minutes</SelectItem>
                <SelectItem value="60">1 hour</SelectItem>
                <SelectItem value="120">2 hours</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="pt-4">
            <Button variant="outline" className="w-full" onClick={() => signOut()}>
              <LogOut className="mr-2 h-4 w-4" /> Sign Out
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
