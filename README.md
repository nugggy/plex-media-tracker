# Plex Media Tracker

Tracks what is out and what is coming for the things you care about: new records
from the artists in your Plex music library, and films and episodes from your
Plex watchlist.

It runs as a container on the NAS, beside Plex, and holds the one copy of
everything. The dashboard opens in any browser, and the Android app shows the
same library, so whatever you do on the phone shows on the desktop page too.
Everyone signs in with the Plex account that owns the server. Setting it up is
covered in [docs/nas-setup.md](docs/nas-setup.md).

The phone keeps a copy of the last thing it loaded from each tab, so when the
NAS cannot be reached it still shows those lists, with a note saying when they
were saved. Changes need the NAS, and the app says so rather than losing them.

## Getting started on a PC

It still runs on a PC on its own, for trying changes out. That copy has its own
database and needs no sign-in, because only that PC can reach it. You need
Node 24 or newer. Check with `node --version`.

1. Double-click `start-plex-media-tracker.cmd`. It opens <http://localhost:7000>.
2. Go to Settings, add your Plex server URL and token, press Test connection,
   pick your music library, and save.
3. Press Scan now.

### Finding your Plex token

In Plex, open any album, choose Get Info, then View XML. The address bar of the
page that opens ends in `X-Plex-Token=...`. That value is the token. The same
token reaches your watchlist, because it is an account token.

## Keeping it current

One button, **Check for updates**, does everything, in two halves that run
side by side.

The quick half takes under a minute. It re-reads your Plex library, syncs the
watchlist, pulls episode schedules and checks film release dates. None of it
touches MusicBrainz. The parts that use different services run at the same
time, and the long reads (library pages, show schedules, film dates) are done
several at once.

The music half asks MusicBrainz about your artists, and MusicBrainz allows only
one request per second, so that half cannot be sped up the same way. It only
asks about artists not checked within the "Re-check each artist every" setting, so
most runs are short. The first run, or one after a long gap, takes twenty to
forty minutes. When MusicBrainz is busy and turns requests away, every request
slows down for a couple of minutes and each one is tried up to five times
before that artist is left for the next run.

The progress strip says what the music half is doing, with the quick half on a
line of its own, and about how long is left. You can press Stop at any point
and everything done so far is saved.

The quick half also runs on its own when the app starts, so opening the dashboard
shows current watchlist and episode information without you pressing anything.
It is skipped when a full refresh finished cleanly in the last two hours, which
keeps the phone from re-syncing every time it is opened. Turn it off in
Settings if you would rather it did not run at all.

Anything else the app is waiting on shows a thin bar along the top of the
page, with what it is loading and about how long is left. The estimate comes
from how long the same thing took the last few times on that device. The
Suggestions, Trending and Lyrics jobs each have their own strip with a count,
time so far and time left, timed against their last good run.

A start-up refresh only rewalks a show's episodes when the watchlist says its
last episode date moved, or when it has not been walked for twelve hours.
Pressing a refresh button, or Check for updates, walks every show.

## The tabs

Seven tabs run along the top: Out now, Coming soon, Dashboard, Following,
Discover, Library and Settings. Following, Discover and Library each hold a
few views, picked by a switch at the top of the page, and each remembers the
view you last had open.

On a phone, or any narrow window, the tabs move to a bar along the bottom with
five buttons: Out now, Coming soon, Dashboard, Following and More. More holds
Discover, Library and Settings.

**Out now** is what has landed recently. It opens on the whole window the app
tracks, which is the "treat a release as recent for" setting, so the list and
the number on the tab cover the same period. It also opens with **Hide what I
have** ticked, so the list is what is still to get. Untick it to see everything
that has landed, including what is already on your server. Those rows carry a
green **In Plex** tick. For shows the tick is per episode, not per series, so an
aired episode you have not downloaded stays unticked.

The number on each feed's tab always matches the "Showing" line under its
filters, so it counts what the tab shows with its current window and filters.
On the default views that is what there is still to get for Out now, and the
next 7 days for Coming soon. When a filter hides everything, the empty list
says which one, with a button to undo it.

**Coming soon** is what is dated ahead. Defaults to the next 7 days. Both feeds
carry the same controls: a search box, type chips for Albums, EPs,
Films and Shows, a sort order, and the time window.

The app tracks albums and EPs from MusicBrainz. It does not track singles.
When MusicBrainz knows only the month or the year of a release, the row shows
just that, for example November 2026, and stays in Coming soon until that
month or year is over.

Both feeds group by day, under a heading naming the weekday and how far off it
is, so you can see what lands on each day. Headings appear only while the list
is in date order, since under Title A to Z they would fragment into one heading
per row.

When several episodes of one series arrive together, they collapse into one row
showing the range, which opens to list them individually. A weekly show stays a
single ordinary row.

Episodes are badged with what they are. The first episode of a series is a
series premiere, the first of any later season a season premiere, and the last
of a season a season finale, which becomes a series finale once Plex stops
calling the show continuing. A finale is only named once Plex lists the whole
season, because it announces a season a few episodes at a time and the newest
row is usually just the newest announced. A badge always sits beside the episode
it describes, so a collapsed run of several episodes carries none of its own:
open the row to see which episode is the premiere or the finale.

**Following** holds what the app tracks for you, in two views: Watchlist and
Artists.

**Watchlist** is your Plex watchlist, 309 items at last count. Removing here
removes it from Plex as well, and removing it in Plex removes it here. There is
an undo for the last removal.

**Artists** lists everything watched for music. It opens on the active
artists, the ones not muted, and the status dropdown also finds artists that
could not be matched. Fix lets you choose between artists sharing a name or
paste a MusicBrainz ID. Mute stops watching someone. An artist you followed by
hand who later turns up in your Plex library is merged into one entry.

Long lists (the watchlist, artists and Upgrades) load a hundred rows at a time
and have an A to Z bar for jumping to a letter.

**Discover** is for finding things you do not follow yet, in four views:
Search, Suggestions, Trending and Friends. It opens on Search.

**Search** looks up a film, show or artist and adds it without leaving the app.
**Details** on a film or show opens the synopsis, cast, director, runtime and
genres in the card. That comes from Plex and needs no key. On the rare title
where Plex lists no cast, a TMDB key fills the actors in.

**Suggestions** are built from what you already own. Artists come from
ListenBrainz similar-artists, which needs no key. Films come from TMDB
recommendations, seeded from the films on your watchlist, and shows from TMDB's
television recommendations, seeded from the shows on your watchlist. Both need
the same free TMDB key as film dates. Music, films and shows are built side by
side. Building takes a few minutes.

Every suggestion carries a picture and a line or two about it. Films and shows
use the poster and synopsis TMDB already sends with a recommendation, so they
cost nothing extra. Artists are looked up one at a time in MusicBrainz, for
where they are from, when they started and what they are tagged as, and then
in Wikidata for a photograph. That is the slow part of a build, around two
seconds an artist, but the answers are kept for a month, so a second build is
quick.

Suggestions show this year onwards by default, because TMDB recommendations
lean heavily on catalogue. Tick **Include previous years** for the rest.

**Trending** is what is popular right now, rather than what is coming for
things you already follow. Films and shows come from TMDB's weekly trending
list and need the same free TMDB key as film dates and Suggestions; without
one they cannot be fetched at all. Country albums come from the US Apple
chart and need no key, so the country album chart works regardless.

**Country top 40** is Billboard's Country Airplay chart, what mainstream US
country radio is playing, cut to the top 40. Billboard publishes it weekly; the
app reads it every day, so a new week's chart shows the day it lands. Billboard
has no feed, so the app reads the chart page itself. If Billboard changes the
page, the top 40 stops refreshing and the tab says it is showing the previous
chart. Watch artist follows the song's first artist, after trying the whole
credit, so a duo is followed as one act.

Each chart runs fifty deep, and the Catalogue tickbox hides anything released
more than a year ago. Shows are exempt from that rule, because the only date
the chart carries for a series is when it first aired, and a show can run for
a decade, so judging one by its premiere would file a series airing new
episodes this week alongside a record from 1973. Albums and films still follow
the rule as normal. By default films and shows keep the full fifty, but the
album chart thins out: in a typical week only about two in five of the top fifty country
albums are less than a year old, the rest being records people have owned for
years. Tick Catalogue to see the whole chart. The rank on each row is fixed
once the chart is built and is never renumbered by hiding catalogue rows, so
hiding catalogue leaves gaps in the sequence, such as 1, 2, 3, 5, 6, 8, rather
than pretending the chart is shorter than it really is. For albums that
rank is Apple's own chart position; for films and shows it is
our position after removing TMDB's duplicate entries, not TMDB's.

Building the charts takes a few minutes, most of it MusicBrainz matching each
country artist at its one-request-a-second limit, though artists are
remembered for a fortnight. The weekly charts are rebuilt on their own once
they are more than a week old, and the top 40 once it is more than a day old,
when the app starts, when you open Trending, and on the NAS every fifteen
minutes. Only the charts that are due are rebuilt. It waits while a music scan is
running, and after a failed rebuild it leaves it six hours before trying
again.

**Friends** shows what the friends on your Plex account have on their
watchlists, read live from plex.tv and kept for half an hour. Plex shares a
friend's list only when that friend allows it, and shares just the title, type
and year, so there are no posters here. Every friend's list is shown together
by default, and a title several friends share floats to the top with their
names on it; pick one friend to see only theirs. Each row says when the title
is already on your own watchlist or on your server, and **Hide what I have**
is ticked to start with so the list is what is new to you. **Add to watchlist**
puts it on your real Plex watchlist, the same as Search does. **Refresh** reads
your friends' lists again and also re-reads your own library and watchlist, so
those marks are current; that shows in the progress strip at the top.

**Library** is housekeeping on what is already on your server, in four views:
Missing episodes, Duplicates, Upgrades and Lyrics. The first three each carry
a count on their switch and a Re-read my library button, and Upgrades also
says how many films you hold at each quality.

**Lyrics** shows which tracks in your music library have no lyrics. Pick an
artist, and an album if you like, or choose Whole library to see every track,
and each track is marked In Plex when Plex already carries a lyrics stream for
it, Stored here when this app holds one, Instrumental, or Missing. Tick
**Missing only** to hide everything else, so the whole library boils down to
the songs still without lyrics anywhere. **Find lyrics** asks LRCLIB about
every missing track in the view. It needs no key. The exact lookup by artist, title, album and
length comes first, and a search by artist and title stands in when that
misses, but a result is only accepted from the same artist and within three
seconds of the track's length, because no lyric is better than the wrong one.
A track LRCLIB does not carry is not asked about again for a fortnight.
**Read** opens a stored lyric in the card, and **Paste lyrics** stores one by
hand, either plain text or a timed LRC file.

Found lyrics are kept in this app until you press **Save to Plex** (desktop
only). That writes each one beside its song on the NAS, with the same name as
the song: timed lyrics as `.lrc`, plain ones as `.txt`, which is how Plex and
Plexamp expect them. It reaches the NAS through its shared folder at the same
address as the Plex server, never replaces an existing lyric file, skips songs
Plex already has lyrics for, then asks Plex to re-read the affected albums.

## Cinema versus digital

Plex gives one date per film, which is normally the cinema release, not the day
you can watch it at home. So films are treated as cinema releases and hidden
behind the **Cinema** tickbox by default.

To separate the two, add a free TMDB API key under Settings. Plex already hands
the app a TMDB id for every watchlist film, so there is no title matching
involved. With a key, Out now lists films on their digital date and only genuine
cinema-only entries stay hidden.

Get a key at <https://www.themoviedb.org/settings/api>.

## Running a scan automatically

`run-scan.cmd` runs one music scan and exits, without opening the dashboard. To
have it run daily, point a Task Scheduler basic task at that file. The faster
Step 1 already runs on every start.

## Where things live

The database sits in `%LOCALAPPDATA%\PlexMediaTracker\plex-media-tracker.db`,
deliberately outside this OneDrive folder. OneDrive syncing a database file
while it is being written corrupts it.

To move it, set `PLEX_TRACKER_DATA_DIR`. For a different port, set
`PLEX_TRACKER_PORT`. On the NAS it is in
`/share/Container/plex-media-tracker/data`.

Dates are compared in Australia/Sydney, not UTC, so something released today
reads as released today rather than as upcoming until mid-morning. The page
pins the same zone, so "today", the date horizons and the catalogue cutoff
agree with the server even on a machine whose clock is set somewhere else.
Dates are written the Australian way, 22 September 2026, and the scan times in
Settings are Sydney times on the 24-hour clock.

## For developers

No runtime dependencies. Node 24 strips the TypeScript types itself and provides
the SQLite driver, HTTP server and fetch, so there is no build step.

```
npm start        # dashboard on port 7000
npm run scan     # one music scan, no dashboard
npm test         # unit tests
npm run typecheck
```

| File | Does |
| --- | --- |
| `src/server.ts` | HTTP server, static files, startup and periodic sync |
| `src/auth.ts` | Sign in with Plex, and sessions, for the NAS server |
| `src/authroutes.ts` | The sign-in endpoints and the session check |
| `mobile/client.ts` | The phone's link to the NAS, and its offline copy |
| `src/api.ts` | JSON endpoints and the unified feed |
| `src/scanner.ts` | The music scan and the quick refresh, with shared progress |
| `src/plex.ts` | The local Plex server |
| `src/plexdiscover.ts` | plex.tv: the watchlist, and adding and removing from it |
| `src/watchlist.ts` | Two-way watchlist sync and the library refresh |
| `src/watchlist-db.ts` | Watchlist storage and its feed |
| `src/episodes.ts` | Episode schedules for continuing shows |
| `src/tmdb.ts` | Cinema and digital film dates |
| `src/musicbrainz.ts` | MusicBrainz, including the rate limiter |
| `src/suggestions.ts` | ListenBrainz and Plex similar-item suggestions |
| `src/artistinfo.ts` | An artist's photograph and description, from MusicBrainz and Wikidata |
| `src/trending.ts` | The TMDB, Apple and Billboard charts, matching them to Plex and MusicBrainz, and what gets stored |
| `src/youtube.ts` | Resolving a title to a YouTube video to embed |
| `src/details.ts` | Synopsis and cast behind a search result |
| `src/matching.ts` | Title and artist name normalisation |
| `src/dates.ts` | Sydney calendar dates |
| `src/db.ts` | Schema and the music queries |
| `public/feed.js` | Filtering, grouping and formatting, with no DOM |
| `public/app.js` | Rendering and events |

The designs are written up in `docs/specs/`.

On a PC the server binds to `127.0.0.1` only, so it is not reachable from other
machines on your network. In the NAS container it listens on the network, and
then every call except signing in needs a session (`src/auth.ts`). Neither your
Plex token nor your TMDB key is ever sent to the browser or the phone. All artwork, including the Trending charts', is proxied through the
server too, so the browser never contacts Plex, Apple, Billboard or TMDB directly.

## Known rough edges

The YouTube lookup reads the public search results page rather than using an
API, so it depends on YouTube's page shape. It now checks each result's title
before accepting it, and returns nothing rather than a wrong video, so a track
YouTube does not carry shows a search link instead of the artist's best known
song. The player names what it is playing, with a link to search if it is wrong.

Two of the 79 continuing shows fail their episode lookup on plex.tv and are
skipped.
