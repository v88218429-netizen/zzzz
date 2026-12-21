# Python Stock Screener: Alpha Vantage API vs. Google Finance | #28 (Python for Finance #7)

- Source: https://www.youtube.com/watch?v=Bsptu_BKIrw
- Video ID: Bsptu_BKIrw
- Task ID: TA_API_2026
- Content type: video
- Author/channel: Brandon Jacobson (Jacobson Enterprises)
- Duration: 12:36
- Discovery query: Google Trends alpha/CSV
- Transcript method: FreeTranscriptAPI
- Generated: 2026-12-21T23:01:00.634639+00:00

## Transcript

[00:00] rown welcome to the 28th video on my
[00:03] channel where I'm building my own
[00:04] digital assistant like Jarvis from the
[00:07] Iron Man comics and videos please
[00:10] subscribe if you want to watch me build
[00:12] it
[00:12] watch my progression and help me if you
[00:15] are also a programmer this is the
[00:18] seventh video in my Python for finance
[00:21] playlist in this video I'm going to show
[00:23] you to stock screeners and what I've
[00:26] been doing with them the first will be
[00:29] using the Alpha Vantage API which you
[00:31] can see here I created a script that
[00:34] iterates through this excel and pull it
[00:39] up of the Russell 3000 stocks and I'm
[00:48] gonna use that alpha alpha Vantage
[00:50] premium API and I'm going to use the
[00:55] Google Finance to show you you know
[00:59] different types of ways you can use
[01:01] these two programs to create your own
[01:04] stock screener just for this video we'll
[01:08] look for stocks that have adjusted close
[01:10] prices over 5% so I've subscribed to
[01:15] this premium version of the API which
[01:17] you can apply here at Alpha Vantage co
[01:20] premium and then you go get premium API
[01:25] key and then I bought this one right
[01:27] here the 30 API requests per minute okay
[01:31] so that would be you know if there are
[01:34] 60 seconds you could only do what's it
[01:38] called the 30 API requests per the
[01:42] minute and so if you're trying to pin
[01:45] constantly a computer program competing
[01:48] in milliseconds so you know they're
[01:50] gonna charge you for that so here you go
[01:53] that's how you get your own premium key
[01:56] they do have a free one right here five
[01:59] API requests per minute
[02:01] 500 requests per day so if we were going
[02:04] to iterate through the Russell 3000 you
[02:07] would hit your API limit for that day
[02:12] also
[02:13] so the premium key has no daily limits
[02:17] all right so this is not an ad and I'm
[02:19] not getting paid for this
[02:21] but Alpha Vantage if you're watching
[02:23] holler at me so let's check it out let's
[02:27] go into PyCharm okay if you want to use
[02:31] this first you go to your command prompt
[02:34] and pip install alpha underscore
[02:37] advantage or I'm sorry alpha - Vantage
[02:42] then down here you'll see from alpha
[02:45] Vantage alpha underscore Vantage time
[02:48] series import time series notice the
[02:53] capitalization here and then I store all
[02:57] my keys since I'm doing this on YouTube
[02:59] in a file called keys so you will have
[03:03] to create your own API key alright so
[03:10] then I created something called stock
[03:12] screener testing so the first thing you
[03:15] do is since we just imported a time
[03:16] series you create an instance of this
[03:20] time series you pass it the key which is
[03:23] the Alpha Vantage API key we just talked
[03:25] about the output format you could do it
[03:28] in a bunch of formats it supports a
[03:30] bunch I juice pandas because that seems
[03:32] to be the Pythons best you know data
[03:35] science platform you could import all
[03:39] the data to excel but we'll get to that
[03:41] in a second then you tell it where the
[03:44] stock listings at so I have a Russell
[03:46] 3000 list in my folder and then you
[03:50] create a data frame using pandas dot
[03:53] read Excel stock listing and then I want
[03:56] it to say that the very first column is
[03:59] the zero with column if you don't pandas
[04:02] makes counts it for you so try and
[04:06] accept like you've seen in all my videos
[04:07] and for each row we're going to iterate
[04:10] through the rows we're going to get the
[04:13] stock symbol starting in row zero and
[04:16] then we're going to pass this data and
[04:17] metadata for the time series gate get
[04:21] daily adjusted we're going to pass it
[04:23] this stock symbol okay and then
[04:26] you have to choose what kind of output
[04:27] size the alpha advantage and one of the
[04:30] keys to it I guess the Alpha Vantage the
[04:33] advantage to it is that you can get
[04:36] hundreds of days and years of this data
[04:39] I'm choosing output size compact okay
[04:43] and so we're going to we have a try
[04:44] within a try try within a try within a
[04:48] for and so if we get a value I'm going
[04:51] to say error with this stock symbol so
[04:53] wherever I got this Russell through
[04:55] thousand for some reason it's either not
[04:57] updated or the stock symbol doesn't
[04:59] match and it will get an error and then
[05:02] I wanted to pass and go back it's gonna
[05:04] pull this adjust to the close price so
[05:06] you created a variable and it's the
[05:09] fifth column called adjusted close I'm
[05:10] gonna sign it to I'm gonna get it from
[05:12] this data its yelling at me because we
[05:15] use meta data also and never called it
[05:17] then I'm going to times it by a hundred
[05:20] because it gives you this massive float
[05:21] so when you times it by 100 it moves the
[05:24] decimal in places over to a decimal that
[05:26] you're used to seeing then we're going
[05:28] to round it by two places then I only
[05:32] want the last one in the series so the
[05:34] output size I think compact gives you
[05:37] the last 200 I just want the last one
[05:39] that's what this negative one it's
[05:41] called splicing and then just for this
[05:43] video this is not my algorithm that I'm
[05:45] gonna use but we're going to say if the
[05:49] last change was over five percent we're
[05:53] going to print that out then we're going
[05:55] to sleep for two seconds so I don't bust
[05:56] my API limit and then if it's not over
[06:00] five percent we're just going to pass
[06:01] through it and then go back to each one
[06:03] and then if we get another error we're
[06:06] gonna print that okay so I'm going to
[06:08] run this
[06:17] okay what's going to do is going to
[06:18] access that excel sheet and go through
[06:21] each stock until it finds one that's
[06:25] over 5% now this has to go through a lot
[06:29] and do the time sleep I am going to
[06:32] speed this up in the video and I will
[06:36] stop the code once it hits one that hits
[06:39] over 5% now on Friday the Dow Jones I
[06:42] think closed over 300 so this shouldn't
[06:46] take too long so let's speed it up okay
[06:52] so I stopped it there we're gonna skip
[06:53] this AAC so that is not a real stock I'm
[06:58] not sure why it keeps that adjusted
[07:00] closed data but we will check out this
[07:02] AAW so let's go to Yahoo Finance and
[07:11] let's look up a a ww
[07:34] and since I'm recording this is taking
[07:36] longer okay and as you can see a aaww
[07:41] closed five point seven two percent a
[07:45] aaww five point seven two percent okay
[07:49] so you can see let's close this so if
[07:55] you scroll up I commented this out but
[07:57] you can assign each one of these and
[07:59] print it out to an Excel if you want so
[08:03] that's the Alpha advantage or alpha
[08:06] Vantage and you can do something similar
[08:10] using the Google Finance API or not the
[08:17] Google Finance API just Google Finance
[08:20] so I opened up that same Russell 2000
[08:22] stock ticker list right and you just
[08:26] open it as Google sheets so we're going
[08:30] to use the Google Finance so this is not
[08:35] going to be a tutorial I don't do
[08:37] tutorials I just walk people through so
[08:39] if you're not sure how to use Excel or
[08:41] Google sheets this might be a little
[08:44] confusing but to access Google Finance
[08:46] you just type in equals Google Finance
[08:50] all right and so it gives you everything
[08:53] it tells you how to do it just like
[08:55] Excel and let's learn more about this
[08:57] Google Finance so here's some samples of
[09:01] how you use it you pass a stock ticker
[09:04] symbol and then you ask it to print out
[09:07] the price and then if you want a date
[09:10] time you could do that you want the
[09:11] daily you can do the last 30 days and
[09:14] then print out just today and then it
[09:18] has all these attributes price price
[09:20] open high/low volume etc etc all the way
[09:24] down and then you can get historical
[09:26] data and then mutual fund data so but
[09:36] most of these are delayed by 20 minutes
[09:39] if you're not accessing historical data
[09:42] so when we ant get the price it's
[09:45] delayed up to 20 minutes when we use the
[09:47] Alpha Vantage
[09:48] API it is not so let's go back to our
[09:51] Google sheets so it's asking you the
[09:55] ticker so we can manually input the
[09:56] ticker if we want or you can just
[09:59] reference the cell a2 okay and let's get
[10:03] go back to our documentation and you can
[10:09] see the one that says change percent the
[10:13] percentage change in price since the
[10:15] previous day's closed so let's do that
[10:17] that's the same thing we just did in
[10:19] Python so then you type in change
[10:22] percent close that off okay let's go all
[10:34] the way down to a aw there we go
[10:39] five point seven two percent so you can
[10:42] drag this all the way down if you want
[10:48] okay it's gonna find them all
[10:50] surprisingly it was fast even though I'm
[10:52] recording let's just call this change
[10:54] percent and then just like Excel you
[10:59] could also just quickly filter off this
[11:04] and say we want to look for you know
[11:11] greater than or equal to five
[11:16] hopefully I have enough stocks for it to
[11:19] find that there we go it found now I
[11:22] only did the code down to the first two
[11:24] hundred you could have to slide it down
[11:26] all the way to the three thousand and
[11:29] it'll find stocks out here over five
[11:32] percent now this is not my algorithm
[11:34] that I'll be using to set up my own
[11:36] stock screener but this is how I am
[11:40] starting it and using it so those are
[11:45] the two ways that you can do this you
[11:49] can use them together there's a Google
[11:50] sheets API if you want I will definitely
[11:53] do a video on that because I would like
[11:54] to use the Google Docs API but if you're
[12:00] going to set up a trading bot
[12:02] that uses real-time data you'd probably
[12:04] want to use the Alpha Vantage if you're
[12:06] going to set up something like mine
[12:07] which uses the adjusted clothes price
[12:10] then you can use either or I will use
[12:13] Python because it will do it
[12:15] autonomously using Shane my digital
[12:19] assistants so I hope you enjoyed this
[12:22] video let me know in the comments what
[12:24] features you think Shane should have and
[12:26] please remember to like this video
[12:29] subscribe to my channel and hit the
[12:31] notification bell so you know when I
[12:33] post new videos goodbye world
