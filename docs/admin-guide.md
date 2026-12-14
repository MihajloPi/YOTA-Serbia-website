# Admin guide

There is exactly one administrator: the reserved account `admin`. It is separate from any operator callsign and does not book time for itself.

## First setup

1. Set `ADMIN_EMAIL` in the server's `.env` and start the app.
2. Immediately open the site, choose **Sign up**, type `admin` as the callsign and choose a password.
3. A 6-digit code is emailed to `ADMIN_EMAIL`. Enter it in the same browser.

Every later login of the `admin` account also emails a security code to `ADMIN_EMAIL` (valid 10 minutes). Without `ADMIN_EMAIL` the admin cannot log in. The first setup mail is titled "ADMIN account setup code"; once the account exists, trying to register `admin` again is refused like any taken callsign and sends nothing.

**Register the admin account right after the first deploy.** Until it is verified, the pending admin registration is open: anyone who reaches the site can register `admin` again and thereby replace the pending one (the code still goes only to `ADMIN_EMAIL`, so they cannot finish it, but they can invalidate yours). The mail cap of 5 per hour per address also covers the admin setup mails, so repeated attempts can lock you out for up to an hour, and the per-callsign login lockout applies to `admin` as to everyone (several wrong passwords pause logins for that name).

If you receive a code you did not request, do not enter it; register again yourself. Once verified, `admin` cannot be registered again. "Forgot password" for `admin` also mails `ADMIN_EMAIL`.

## Bookings

On the **Admin** page you can create, edit and delete any booking (one or several modes per booking), including past ones. Editing a past booking never adds or removes a strike and never re-sends a reminder that was already sent. The booking window and conflict rules still apply. The 12-hour cancellation lock does not apply to you.

You can add a short public **note** (up to 200 characters) to a booked time. Everyone can see it, so do not put personal data in it.

## Users

- See callsign, name, email, strikes and ban status.
- Reset a password or delete a user (this also removes their bookings and logs).
- **Unban** clears all strikes. **Remove strike** removes the latest one.

You cannot create accounts; operators sign up themselves.

## Logs

Every uploaded log is listed with uploader, callsign, size and note. A copy is also emailed to `ADMIN_EMAIL`. Download or delete logs, and tick **Forwarded** once you have passed a log on. Deleting a log does not give the operator a strike.

## Gallery

Upload, caption and delete QSL cards (JPEG, PNG or WebP, up to 8 MB). Images are re-encoded, which removes location and camera metadata. Make sure nothing private is visible on a card before publishing it.

## Export

Bookings can be exported as CSV. The file contains names, so handle it as personal data.
