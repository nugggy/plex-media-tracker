# Changelog

Every release of Plex Media Tracker, newest first, with the date it came out
in Sydney. The app's What's new page is built from this file, so each release
needs an entry here before it is tagged.

## 2.1.6 (30 December 2026)

- Search on Discover finds actors. Turn on People, then press Films and
  shows on a person to see what they are in, newest first, with who they
  play. Add any of them to your watchlist or open their details from there.
  The Films and Shows chips narrow the list. Talk and news show appearances
  are left off. This needs the free TMDB key in Settings.

## 2.1.5 (28 December 2026)

- Missing episodes no longer lists episodes that don't exist. Plex sometimes
  shows a placeholder for an episode that hasn't been announced, such as
  "Episode 11". When TVMaze carries the show but has never heard of that
  episode, it isn't counted as aired. Episodes you have dismissed are left
  off the list too.

## 2.1.4 (26 December 2026)

- Films and shows on Out now and Coming soon have a Remove button that takes
  them off your Plex watchlist. Press it twice to confirm. On an episode, or a
  run of episodes, it removes the show. Undo it on the Watchlist tab.

## 2.1.3 (26 December 2026)

- Recent plays on the dashboard can be filtered. Search by title, show or
  artist, and narrow the list to one user, one type (films, episodes or
  music) or one device. A line under the filters says how many plays match.
- Recent plays now covers up to the latest 500 plays in the chosen period,
  not just 25, shown 50 at a time with a Show more button.

## 2.1.2 (20 December 2026)

- The NAS image builds again. 2.1.1's image left out the changelog file and
  failed to build, so 2.1.1 reached the phone but never the NAS. Everything
  listed under 2.1.1 arrives on the NAS with this release.

## 2.1.1 (20 December 2026)

- Country top 40 is a view of its own under Discover. It shows Billboard's top
  40 country albums, checked every day, and a Singles tickbox adds the top 40
  from Country Airplay. Trending is now films and shows only.
- The country albums come from Billboard instead of Apple's iTunes chart,
  which counted purchases and favoured small independent releases.
- Billboard gives no release dates, so each record shows the week it first
  charted. Country opens with Catalogue ticked so the whole top 40 shows.
- The version number shows under the title. Pressing it opens What's new,
  every release and what it changed. On the phone, when the app and the
  server are on different versions, both are shown.

## 2.1.0 (20 December 2026)

- Everything the app waits on now shows a bar along the top with what is
  loading and about how long is left, timed from earlier loads on that device.
- Suggestions, Trending and Lyrics each have their own progress strip with a
  count, time so far and time left, timed against their last good run.
- Trending has a new Country top 40, from Billboard's Country Airplay chart,
  checked every day. Only the charts that are due are rebuilt.
- Refresh on the Friends tab also re-reads your library and watchlist.
- A full check runs the quick refresh and the MusicBrainz check side by side.
  Library pages, film and TV sections, show schedules and film dates are read
  several at once, which cut a full schedule refresh from about 47 to 29
  seconds.
- Suggestions build music, films and shows side by side.
- When MusicBrainz turns requests away, every request slows down for two
  minutes and each is tried five times, so a busy night no longer leaves
  artists unchecked.

## 2.0.8 (5 December 2026)

- An artist whose check succeeds after an earlier failure no longer counts as
  unresolved.

## 2.0.7 (5 December 2026)

- When MusicBrainz cannot be reached, the app says why, and a scan where
  every artist failed is recorded as failed instead of "0 new releases".
- A standing warning stays on the page until a music check gets through.
- Each address now gets two seconds to connect, so the NAS, about 285 ms from
  MusicBrainz in Germany, can reach it again.

## 2.0.6 (4 December 2026)

- Library is split into Missing episodes, Duplicates, Upgrades and Lyrics,
  each with its count on the switch.
- Discover opens on Search.

## 2.0.5 (18 October 2026)

- A failed TVMaze lookup no longer replaces a settled Sydney air date with
  the American one, and TVMaze's "too many requests" is waited out and tried
  again.

## 2.0.4 (17 October 2026)

- Larger thumbnails in Out now and Coming soon.

## 2.0.3 (17 October 2026)

- The NAS backs up its database once a day and keeps the newest 14 copies.

## 2.0.2 (17 October 2026)

- The NAS runs the quick refresh hourly.

## 2.0.1 (17 October 2026)

- The phone works at home as well as away, falling back to the home address
  when the public one reaches the modem instead of the NAS.

## 2.0.0 (17 October 2026)

- The app runs in a container on the NAS and holds the one copy of the
  library. Signing in is with the Plex account that owns the server.
- The Android app becomes a client of the NAS. When the NAS cannot be
  reached it shows the last saved lists and refuses changes rather than
  losing them.
- HTTPS through Caddy, a nightly full check, regular quick refreshes, lyric
  files written straight to the music share, and a list of signed-in devices
  in Settings.

## 1.10.0 (13 October 2026)

- Phones get a bottom bar, a one-line header and a More page.
- Feed rows are compact, and Trending and Suggestions are poster grids.
- Long lists load a hundred rows at a time with an A to Z bar.
- An empty feed says which filter is hiding everything.
- Tab numbers match what each tab shows.
- Trending rebuilds its charts on its own once they are a week old.

## 1.9.4 (13 October 2026)

- The PC server refuses requests from other websites, and Android no longer
  backs up the database to Google Drive.
- Month-only and year-only release dates no longer show as out early.
- Singles are gone from tracking, settings and the charts. EPs stay.
- Better support for screen readers and keyboards, and larger touch targets.

## 1.9.3 (10 October 2026)

- Find lyrics asks LRCLIB again about songs it missed before.

## 1.9.2 (10 October 2026)

- The phone checks for updates without running into GitHub's hourly limit.

## 1.9.1 (10 October 2026)

- The desktop page says when the app needs restarting after an update.

## 1.9.0 (10 October 2026)

- Save to Plex writes found lyrics beside each song, so Plex and Plexamp
  show them.
- Messages for work still running are neutral rather than red.

## 1.8.0 (10 October 2026)

- Pure black theme.
- A finished sync says "Sync successful." or gives one plain reason it
  failed.
- The sync strip shows how long it has been going and about how long is left.
- Search moves to Discover.

## 1.7.3 (3 October 2026)

- A sync that cannot reach the server reports the stored counts instead of
  zero.

## 1.7.2 (3 October 2026)

- Undoes the 1.7.1 change, which hid episodes that were really missing.

## 1.7.1 (3 October 2026)

- Split-segment episodes count as held when the server has the doubles.

## 1.7.0 (30 September 2026)

- Seven tabs instead of twelve: Following, Discover and Library each group
  several views and remember the one you last had open.

## 1.6.1 (29 September 2026)

- Film and show posters show whole in Out now and Coming soon.

## 1.6.0 (29 September 2026)

- Lyrics can list the whole library, with a Missing only toggle.
- Bigger release artwork.

## 1.5.0 (29 September 2026)

- New Friends tab: what your Plex friends have on their watchlists.
- New Lyrics tab: which tracks have no lyrics, and finding them on LRCLIB.

## 1.4.0 (29 September 2026)

- The start-up sync is much faster: it skips a run when one finished in the
  last two hours, and only rewalks shows whose schedule could have changed.
- When the server does not answer, the message lists every address tried and
  why each failed.
- The phone has its own launcher icon.

## 1.3.1 (28 September 2026)

- The phone reaches the server at home when it cannot resolve plex.direct.

## 1.3.0 (28 September 2026)

- New Dashboard tab: what is playing now, library counts, recently added and
  watch history.
- Black theme.

## 1.2.1 (27 September 2026)

- The phone app can update itself from Settings.

## 1.2.0 (27 September 2026)

- The Android app, with signed releases and download links in both apps.
- The Plex server is found automatically, so the app works away from home.
- Episode air times in Sydney from TVMaze.

## 1.1.0 (22 September 2026)

- The project's first version under version control: new records from your
  Plex artists, and films and shows from your Plex watchlist.
