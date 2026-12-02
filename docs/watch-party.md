# Watch party

A watch party lets friends watch what you are playing, in sync, from a link.
They don't need a Nuvio account, an addon, or a debrid service: a browser is
enough.

## Starting one

In the player, **Watch party** in the top bar opens the party panel. **Start a
watch party** gives you a link to send. The panel then shows who is watching, a
switch that lets guests play, pause and seek, and **End party**.

The link stays in the player's address, so reloading the page keeps you the host
of the same party. Moving to the next episode, or picking another source, takes
the guests along.

## Joining one

A guest opens the link, types a name and joins. The player starts where the
party is and follows it from then on: the host's play, pause and seek reach
every guest within a moment. A guest who drifts behind (a slow connection) is
moved back to the party's position.

Until the host flips the switch, only the host controls playback: a guest's own
pause or seek is undone, and the guest's player says so. With the switch on,
anyone can play, pause or seek, and the last one wins. A guest always keeps
their own volume and subtitles.

The guest sees the subtitles your addons found for the video. Up to 20 guests
can join a party, and everyone in it gets a notice when someone joins or leaves.

## How the video reaches guests

Guests don't get your stream link. The video goes through this server: it
fetches the source the host is playing and passes the bytes on, the same way the
[download proxy](security#the-download-proxy) does. So:

- your debrid link stays private, and your debrid service sees one address, not
  one per guest (many treat several addresses at once as account sharing);
- this server uploads the video once per guest. Host it where that bandwidth is
  available.

Two kinds of source can't be shared: a downloaded video (it lives in your
browser only) and an HLS stream (`.m3u8`), whose playlist points at segments the
relay doesn't carry. The panel says so; pick a direct file in **Sources**.

## How long a party lasts

A party ends when the host ends it, starts another one, or has had no player
open on it for 10 minutes, and after 12 hours in any case. Parties live in the
server's memory, so restarting the server ends them too. Guests see that the
party has ended, and its link stops working.
