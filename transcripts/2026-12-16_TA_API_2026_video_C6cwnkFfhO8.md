# No-Code Google Trends API Data Scraping with SerpApi (Still Works in 2026)

- Source: https://www.youtube.com/watch?v=C6cwnkFfhO8
- Video ID: C6cwnkFfhO8
- Task ID: TA_API_2026
- Content type: video
- Author/channel: Stevesie Data
- Duration: 8:30
- Discovery query: Google Trends alpha/CSV
- Transcript method: FreeTranscriptAPI
- Generated: 2026-12-16T07:42:54.460953+00:00

## Transcript

[00:00] if you are looking for a Google Trends
[00:01] API to scrape data on trending searches
[00:04] with perhaps for hashtag or keyword
[00:06] research then I'm going to show you my
[00:08] top pick for scraping massive amounts of
[00:11] historical data from the Google Trends
[00:13] API let's get started by going to Google
[00:16] Trends at trends. goole.com then type in
[00:18] any search term to see the historical
[00:20] Trends data I'm going to use coffee to
[00:23] keep this family friendly as we start
[00:25] and here we can select the country as
[00:27] well as the time period to show the data
[00:28] for I highly recommend changing this you
[00:31] probably don't want the past day you
[00:32] probably want something like the past 5
[00:33] years in which Google Trends will show
[00:35] you weekly time resolution this becomes
[00:37] important later on and you can restrict
[00:39] this to categories if you have an
[00:41] ambiguous search term but we won't cover
[00:42] that in this video we'll scrape this
[00:44] chart in just a second but I do want to
[00:45] point out for anyone new to Google
[00:47] Trends that this is relative interest so
[00:48] it's always going to Peak at 100 if you
[00:50] type in a single search term so here
[00:52] coffee peaked uh December 24th 2023
[00:55] roughly around Christmas time if I type
[00:57] in beer it's going to have a separate
[00:59] Peak at 100 100 so these 100s are going
[01:01] to be specific to each search term until
[01:04] you compare them to one another so I
[01:06] compare beer to coffee one of them is
[01:09] going to spike at 100 and show us the
[01:11] relative popularity difference so I can
[01:13] see for every single time span coffee is
[01:15] more popular than beer and Peaks here at
[01:17] 100 so all of the numbers for beer are
[01:20] now relative to coffee's top trending
[01:22] search week they beer is not going to
[01:23] Peak at 100 anymore and we can see that
[01:25] coffee was a little bit more popular
[01:27] than beer 5 years ago but it's way more
[01:29] popular than beer now beer you better
[01:31] step up your game and to scrape this
[01:33] data I just click this button here and
[01:34] it downloads as a CSV file for once
[01:37] Google actually wants us to have this
[01:38] raw data and I open this CSV in Google
[01:41] Sheets and I can now recreate my own
[01:43] graph of what we just saw on the Google
[01:44] Trends website pretty cool and I can
[01:46] keep adding more Search terms to
[01:48] download the relative popularity over
[01:51] time with that down arrow and scrape as
[01:53] many csvs as I want from Google where
[01:55] this becomes tricky is if you have a
[01:56] large list of keywords you want to
[01:58] download the historical data for like
[02:00] say a list of over a th000 it's not
[02:03] practical to manually enter all of these
[02:05] in which is why there's a Google Trends
[02:08] API that Ser API provides and is my top
[02:11] pick Link in the description by the way
[02:13] this is a freemium service but they give
[02:14] you 100 free searches a month which is
[02:16] pretty cool anyway to use this you put a
[02:18] list of Search terms in this Q parameter
[02:20] and the API will give you back that raw
[02:22] data from Google specify your country in
[02:24] the Geo parameter or leave it out but I
[02:26] highly recommend specifying it by
[02:28] default you'll get back that time series
[02:30] I showed you before but you can get back
[02:31] other data like if you want to get back
[02:33] the maps that are shown on Google Trends
[02:35] you can do that and the last parameter I
[02:37] want to talk about is pretty important
[02:39] you probably want to specify the time
[02:40] range to get the data back from so
[02:42] either 5 years all or maybe you want the
[02:44] pass 90 days 30 days Etc so definitely
[02:47] pay attention to this date parameter and
[02:49] depending on what you provide there will
[02:51] dictate the time resolution you get so
[02:52] here I'm in the past 5 years and I'm
[02:54] getting weekly data back however if I
[02:56] change this to all from 2004 P to
[03:00] present it changes to monthly resolution
[03:03] so you're going to lose the week by week
[03:05] data resolution if you change to all so
[03:07] keep that in mind when making your
[03:08] selection to start using this API hit to
[03:11] Ser ai.com you can see they have a wide
[03:13] range of Google API so they don't do
[03:15] just Trends they do Google Search and a
[03:17] lot of other things and as I mentioned
[03:19] earlier they offer a free forever plan
[03:21] you have to scroll down to find it but
[03:23] it gives you 100 searches a month for $0
[03:26] once you sign up you can use this
[03:28] playground here to interact with their
[03:30] API you can see it's sort of loading
[03:32] Google in real time you can select your
[03:33] Geographic selection here so United
[03:35] States then it'll reload that little
[03:37] kitten in the bottom left is doing its
[03:39] thing so it seems to be loading up
[03:41] Google and then scraping the data
[03:43] directly from its loaded Google
[03:44] rendering or maybe this is someone
[03:46] manually accessing Google for legal
[03:48] reasons and we can see the data here is
[03:50] replicated on the bottom right pane in
[03:51] this Json now if you need help
[03:53] Translating that Json into a usable
[03:55] format like a denormalized CSV you can
[03:58] ingest into a database that's what my
[04:00] service does Link in the description you
[04:02] just need to provide your API key and we
[04:04] make sur API queries on your behalf and
[04:06] parse out the data into a more usable
[04:08] and downloadable format you can throw
[04:10] into your own database I'll do a quick
[04:12] demo here with three Search terms plop
[04:14] in my Ser API key and this will count as
[04:16] one search towards my 100 limit so keep
[04:18] that in mind when you use this platform
[04:20] it is premium by the way you can
[04:22] download up to 10 rows of data per day
[04:23] for free with my service and to download
[04:25] a database friendly CSV look for this
[04:28] inner collection here that ends in
[04:29] values you'll see a row for each search
[04:31] term here and they're going to vary and
[04:33] then click download CSV here's the file
[04:35] in Google Sheets so each row is going to
[04:37] be a search term and a week as well as
[04:40] its relative popularity to the most
[04:42] popular search term coffee at Christmas
[04:45] time as we saw so these columns on the
[04:47] right are unnecessary you can just
[04:48] delete them you don't need them and I
[04:49] just want to point out this format is
[04:51] different from before where we had the
[04:53] Search terms in the columns so if we
[04:55] have a list of a thousand keywords we
[04:57] don't want a database table to have a
[04:58] thousand columns that's not a good idea
[05:01] instead we have one column for the
[05:03] keyword one column for the relative
[05:04] popularity and another column for the
[05:06] time period start date so back to
[05:08] quering the API if you scroll down a bit
[05:10] you can customize more of these options
[05:12] we just use the default so I want to
[05:13] make sure I only query the us and we can
[05:15] set some of these other options here if
[05:17] we'd like to do more advanced things I
[05:18] won't cover in this video but let me
[05:19] know in the comments if you'd like me to
[05:21] cover them then here I want to get the
[05:22] past 5 years so I copy this value here
[05:25] today space 5 - y I don't know why they
[05:28] had to put it in that format but
[05:29] whatever and we can get the correct CSV
[05:32] it just takes a little while cuz it's a
[05:33] little bit more data all right so now we
[05:35] got them and we can download them and be
[05:36] on our merry way and injust them into
[05:38] our own database assuming that's what
[05:40] your goal is for using a Google Trends
[05:41] API but what if I have a th000 keywords
[05:44] I can only enter five at a time here
[05:45] just scroll up and look for this
[05:47] workflow here and import it now I can
[05:49] enter as many search trims as I want one
[05:51] per line so I can paste in a list of all
[05:53] thousand keywords but if you're trying
[05:55] to save money you're probably going to
[05:56] try to do five per line because it's the
[05:58] max Sur API will accept this way you use
[06:00] a fifth of the search credits from Ser
[06:02] API but that's not going to be a good
[06:05] idea because remember the data returned
[06:07] is going to be relative to each group so
[06:09] when I do this next group here Coke
[06:11] Pepsi Sprite etc those scores are going
[06:13] to be relative to whichever was the most
[06:15] popular but anyway let me just show you
[06:17] what will happen in case you don't
[06:18] believe me so here I'm trying to stuff
[06:20] in as many keywords as possible then I
[06:22] paste in my Ser API key and then I add
[06:24] any other location parameters I want I
[06:26] can also enter in multiple locations if
[06:29] I'd like however that will make
[06:30] additional requests and consume more of
[06:32] my credits so instead of three credits I
[06:34] would now be consuming six credits so
[06:35] I'm just going to do one for now and
[06:37] again you can also set any of these
[06:38] other options if you'd like and then
[06:40] here for time rage I'm just going to do
[06:41] the past 5 years as I did before now I
[06:43] just run this workflow and stevy data
[06:45] will query the surp API and combine all
[06:47] the results together for me into a
[06:49] single CSV file I can ingest into a
[06:51] database so here I can see it made three
[06:53] requests consuming three search credits
[06:55] from Ser API here are all the queries it
[06:57] threw in and I can see the response
[06:58] sizes I got quite a bit of data back
[07:00] from each request and it combines it all
[07:02] together into this CSV file I loaded
[07:04] into Google Sheets so column C maintains
[07:07] a reference to the input so I have some
[07:09] idea of what the popularity score is
[07:11] relative to but it's still not ideal in
[07:13] my opinion so I suggest not doing it
[07:15] this way so as you can see here when I
[07:17] ingest this into a database I'm going to
[07:18] have a column for the keyword a column
[07:20] for the interest and then a column for
[07:21] the time and if this interest is
[07:23] relative to the group that that keyword
[07:25] happened to be evaluated with it's not
[07:27] super useful instead I suggest just just
[07:29] putting in one query per line at least
[07:32] this way your relative popularity is
[07:34] going to be isolated to each keyword
[07:36] when you ingest it into a database or do
[07:38] your analysis so again this is going to
[07:40] be a little bit more expensive you're
[07:41] going to have to pay for each of these
[07:42] Search terms one credit to serp API but
[07:45] your data will be a little bit cleaner
[07:46] and more obvious to you when you're
[07:48] evaluating it and your analysis so I
[07:50] hope you guys find this useful this is
[07:52] really the only use case I could see you
[07:54] guys wanting to use an API for with
[07:55] Google Trends if you need real time
[07:58] access to the data I would not recommend
[08:00] it think of something else because the
[08:02] API will get kind of flaky and fail on
[08:05] you I was actually going to publish this
[08:06] video last Wednesday but the Sur API
[08:09] just stopped working for like an hour or
[08:11] two and I wasn't able to use it just to
[08:13] clarify only the Google Trends API not
[08:15] the entire Ser API so that's not a good
[08:18] sign if you need it to be 100% reliable
[08:20] but if you need to do bulk scraping like
[08:21] I showed you in this video hopefully you
[08:23] found the instructions and tools I have
[08:25] useful thanks for watching let me know
[08:27] your thoughts in the comments and have a
[08:28] wonderful day yeah
