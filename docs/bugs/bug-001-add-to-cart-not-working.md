# BUG-001: Add to Cart does not add the selected persona

## Steps to reproduce
1. Open http://localhost:5173.
2. Sign in with the supplied test account.
3. Select a persona agent to open its details.
4. Click **Add to Cart**.
5. Open the cart and check for the selected persona.

## Expected behavior
The selected persona is added to the cart and appears when the cart is opened.

## Actual behavior
User reports that **Add to Cart** does not work after selecting a persona.
The exact UI response and whether the cart changes have not been independently verified.

## Verification status
Blocked at authentication: the sign-in form requires an email address, but the
supplied account identifier is a username. The account email is needed to
complete reproduction. No application code was changed.

## Screenshots
None; the reported cart failure could not be reached.
