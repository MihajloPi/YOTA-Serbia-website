# User guide

The site schedules operating time on the shared Serbian YOTA callsigns during December. Only licensed operators with a Serbian callsign (`YT` or `YU` prefix) may operate.

## Create an account

1. Choose **Sign up** and enter your callsign, first and last name, email address and a password (at least 8 characters, not a common one).
2. Enter the 6-digit code sent to your email. It is valid for 15 minutes; you can ask for a new one after 60 seconds.
3. **Every time you log in**, after your password the site emails you a fresh 6-digit security code (valid 10 minutes; you can ask for another after 60 seconds). Enter it to finish logging in. This keeps bots out. If you get a login code you did not ask for, someone knows your password: change it with **Forgot password**.
4. If you forget your password, use **Forgot password** to get a link that is valid for 30 minutes.

The sending mailbox has a daily limit (Gmail: about 500 messages), so very busy days may delay mail; if login codes are paused for the day you will see a "try again later" message.

Your name is visible only to you and the administrator. The public calendar shows only your callsign.

## Book a time

- Open the calendar and pick the callsign tab (YT or YU).
- Tap the first and then the last 30-minute slot, or drag with the mouse (keyboard: arrow keys move, Enter selects). On a touch screen you can also press, hold and drag. On a crowded day, where blocks of others cover the slots, use **Book a time** above the calendar and type the start and end, or open a block and press **Book this time**; the dialog also has typed start and end fields.
- Choose **one or more bands and one or more modes** (every band x mode combination is booked; there is no limit, you may pick every band and every mode). Options another operator already holds at that time are grey and marked "taken" (they update live). You can use several bands and modes on the same callsign at once, but not both YOTA callsigns at the same time. Then confirm. You get a confirmation email.
- A block is drawn as equal stripes, one per band/mode combination, up to 8. With more combinations it gets a hatched multi-colour fill and the text "14 bands · 8 modes"; open it for the full list. Overlapping bookings of one operator are shown for exactly the combinations that were booked, never as a cross product.

**Rules**

- Bookings run from 1 December 00:00 UTC to 31 December 23:59 UTC (the last block ends at 1 January 00:00 UTC), in 30-minute blocks.
- A booking is refused only if the same callsign, band **and** mode are already taken at that time; the message names the modes that clash and nothing is booked.
- You may hold several modes on the same callsign and band at once, but you cannot book a different band or callsign at the same time yourself.
- Starting within 12 hours: you may book it, but you cannot cancel those blocks yourself. After each session, send your log within 48 hours.

## UTC and local time

Radio amateurs use UTC. In December, Serbia is UTC+1: 18:00 UTC is 19:00 in Serbia. Switch between **UTC** and **Local** in the header; "Local" means the time zone of your device. Bookings are always stored in UTC.

## Logging in, remembered browsers and cookies

Every login first asks for the password and then for a 6-digit code sent to your email (valid 10 minutes). After you enter the code once, the site remembers that browser for 90 days and does not ask again there; a new browser or device always gets the code. The administrator account is always asked. Changing or resetting your password, or a ban, forgets all remembered browsers. **My slots > Sign out of all devices** does the same on request. On a shared or public computer use a private window.

The site sets only strictly necessary cookies, no tracking and no advertising: `yota_sid` (login session, 30 days), `yota_lc` (code step, kept up to 30 minutes; the code itself is valid 10 minutes), `yota_td` (remembered browser, 90 days) and `yota_prefs` (your settings: language, theme, time display and last choices; 365 days, written only when you change a setting). A one-time notice explains this; the footer link **Cookies** reopens it.

## Cancel or shorten

Use the gear button on your block, or **My slots**.

You can cancel a block only up to **12 hours before it starts**. A booking made less than 12 hours ahead cannot be cancelled by you. If you cannot make it, contact the administrator.

## Reminders and logs

- **1 hour before** your session you get an email so you can set up your station.
- After a session, upload your log on **Send log** (ADIF `.adi`/`.adif` or Cabrillo `.log`/`.cbr`, up to 5 MB).
- The log is due **48 hours** after the session ends. Reminders are sent after 24, 36 and 47 hours.
- **Three missed logs in a row** pause booking: (counted per event year: a new year starts with a clean slate) your future bookings are cancelled. You can still log in and send logs. Only the administrator can lift the pause.

A "session" is your back-to-back blocks on one callsign.

## Other features

- **Calendar feeds:** subscribe to a callsign's live feed from the home page, the calendar page or My slots (copy the address, open it in your calendar app, or add it to Google Calendar). The feed stays up to date by itself as people book and cancel; there is no download button on purpose, because a downloaded copy would go stale.
- **Gallery:** received QSL cards.
- **Language and theme:** Serbian, Hungarian or English, and light, dark or system theme, in the header.

## Times and clocks

The clock in the header follows the site's server, not your device. If your device clock is more than 2 minutes off you will see a notice; bookings are still checked against the server. The booking period ends on 1 Jan at 00:00 UTC (the last block is 23:30-00:00 UTC on 31 Dec). If a code has expired while you were waiting, press "Send a new code" on the same screen. If you reload the page during sign-up confirmation or during the code step, you stay on that step.
