# Reconnect Outlook and Canvas

After the application update and migration are live, open [Settings → Integrations](https://scholarcal.com/settings?tab=integrations) in ScholarCal on the web.

1. Under **Microsoft Calendar**, click **Reconnect Outlook**. Select your personal Outlook.com account and approve the Microsoft permissions. If the scheduled sync has already restored the connection, the card will say **Connected** instead.
2. Return to **Settings → Integrations → Microsoft Calendar**. Click **Sync now** and check that **Last synced** advances.
## Canvas calendar link

Under **Canvas iCal Feed**, click **Refresh now**. If the link fails, open **Calendar → Calendar Feed** in Canvas and copy the current link. Choose **Update link**, paste it, and click **Refresh now**. No API token is needed. Keep this private link out of chat and screenshots.

## Optional Canvas API access

1. In [FAU Canvas](https://canvas.fau.edu/profile/settings), open **Account → Settings → New Access Token**. Enter ScholarCal as the purpose, click **Generate Token**, and copy the token.
2. In ScholarCal, open **Settings → Integrations → Canvas LMS → Reconnect Canvas**. Verify **Canvas domain** is `canvas.fau.edu`, paste the token into **Access token**, then click **Connect Canvas**. Leave **Canvas iCal Feed** alone.
3. Check **Last synced** and compare a current assignment and course event with Canvas. If Canvas rejects the token, generate a fresh one. If the school disables personal tokens, ask its Canvas administrator about access.

The connection form starts a course sync immediately. Scheduled runs follow every 30 minutes. Keep tokens out of chat, screenshots and issue reports.
