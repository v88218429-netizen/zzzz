# How to get Historical stock price data using Google Finance

- Source: https://www.youtube.com/watch?v=e4b-FY1uPU8
- Video ID: e4b-FY1uPU8
- Task ID: TA_API_2026
- Content type: video
- Author/channel: FinShiksha
- Duration: 9:22
- Discovery query: Google Trends alpha/CSV
- Transcript method: FreeTranscriptAPI
- Generated: 2026-12-22T21:27:30.580758+00:00

## Transcript

[00:00] Where do you download historical stock
[00:02] prices from?
[00:07] Let's try and understand that in this
[00:09] particular video.
[00:10] So, the first place where, you know, you
[00:13] can find that data that comes to your
[00:14] mind is going to be the stock exchange
[00:16] website, right? How many say a BSE
[00:17] website page data and I can push it
[00:19] again.
[00:20] And generally when you kind of go to
[00:22] that website, you'll try and kind of get
[00:24] data. Let's say we're trying to find out
[00:25] data for Infosys. So, on the NSE
[00:28] website, I can go to this tab called
[00:30] market data. Our market data may when we
[00:32] go down then, you know,
[00:33] you'll have a tab called historical
[00:35] reports. I can click on that. I can go
[00:37] to security wise price volume archives
[00:40] and I can click on that.
[00:42] I can put the symbol of the company and
[00:46] we will get Infosys.
[00:49] Infi.
[00:50] And I can let's say get one year data.
[00:53] But let's say if I want more than one
[00:54] year data, then what do I do? So, I put
[00:56] custom.
[00:57] And here let's say we go back a few
[01:01] years. Let's say I want data from
[01:03] April 15th, 2023 till 2025.
[01:07] And I click on go.
[01:09] And you realize it sort of throws an
[01:12] issue that you can only download data
[01:14] for one year. Range can't be more than
[01:16] one year. So, if you want four years of
[01:18] data,
[01:19] you have to either do it manually again
[01:20] and again for each of the years and then
[01:22] pull out that data and work with that,
[01:24] right?
[01:28] Let's try BSE. So, the next thing is we
[01:30] go to BSE website and when we go on the
[01:32] BSE website, right at the bottom of the
[01:34] BSE website, you'll find this tab called
[01:36] historical data.
[01:38] So, you click on historical data, it'll
[01:40] take you to a page where you have equity
[01:42] indices, all of that. Let's say I click
[01:43] on equity.
[01:44] Equity will say historical stock prices.
[01:48] Right? And I click on historical stock
[01:49] prices. I go there. I can put the
[01:51] security name here as well. Let's say
[01:53] Infosys.
[01:55] I put the date from a particular period.
[01:58] Let's say I go to April 2023. Once
[02:00] again, 15th of April, argument's sake,
[02:03] all the way up to now, and I click on
[02:05] submit,
[02:07] and I get the same error,
[02:09] which is that the data has to be
[02:11] not more than 1 year. Period cannot be
[02:14] more than 12 months, and that then again
[02:16] gives me the same problem that I have to
[02:18] either try it 1 year at a time and keep
[02:20] repeating it. So, what solves that
[02:22] problem for us, right? So, we go to
[02:25] Google Finance.
[02:26] Right? You can just open a Google Sheet
[02:29] with your Google account, and just try
[02:31] and go there. And what we're going to
[02:33] use is a function called Google Finance.
[02:35] So, Google Finance,
[02:38] if you see, if I start typing here, will
[02:41] give me the parameters. And the
[02:43] parameters include a ticker, an
[02:45] attribute, start date, end date, and an
[02:48] interval. Right?
[02:50] Yeah, syntax is how we take the formula.
[02:53] If we see the formula
[02:55] clearly, then what you're going to see
[02:57] here is Google Finance, and then it says
[02:59] NSE
[03:01] colon INFY, exchange name and the stock
[03:03] name. Then you say parameter that you
[03:05] want to derive is price.
[03:08] What is the start date? What is the end
[03:10] date? And do you need daily data or
[03:12] weekly data, for example? So, that's the
[03:15] sort of spectrum that is there. If I
[03:18] copy this, for example,
[03:20] I go here, and I click equals to and
[03:23] paste it here. Right?
[03:25] String copy here. Uh, the string detail
[03:28] will be here.
[03:29] The first parameter that you see is the
[03:31] name of the exchange and that of the
[03:34] stock, NSE colon INFY,
[03:37] inverted commas. Then the next parameter
[03:39] is price, which we derive.
[03:41] Pull out
[03:43] date from where we start and where we
[03:45] end.
[03:48] And daily data is what I need. If I
[03:51] enter, then it'll automatically load
[03:54] data starting from 1st of Jan 2021
[03:57] because that was the parameter we had
[03:58] given.
[03:59] And if I change this to 2020, then it'll
[04:02] start and load data from 1st of Jan 2020
[04:05] all the way up to the latest data point
[04:08] that I have put there. Where do I want
[04:09] the data to be till? So, because I put
[04:12] 2024,
[04:14] uh December 31st, we got this data and
[04:17] this data kind of came out. Now, if I
[04:19] want to try this with another stock, for
[04:21] example, I can go to the Google Finance
[04:23] tab and let's I click on
[04:25] Tata Motors. Right, now the thing that
[04:28] is important is I need the string.
[04:30] The code of the stock is needed here.
[04:33] And if you see here on the top, you see
[04:35] NSE: Tata Motors is what we are
[04:38] basically looking at, right? So, if I go
[04:40] here and instead of INFY,
[04:43] instead of INFY, if I just say write
[04:48] Tata Motors,
[04:50] right, let's say I put Tata Motors and
[04:53] press enter, I should get the data for
[04:55] Tata Motors over that period. Right?
[04:58] Uh gives adjusted data for bonuses,
[05:01] splits, etc. So, you don't need to do
[05:02] anything. Data up got directly adjusted,
[05:04] okay? All right, you have got to know
[05:05] what you want to do. This whole thing
[05:07] you can parameterize because when I say
[05:08] parameterize, you can kind of put the
[05:11] cells where you can put input and then
[05:13] you know you can get this data out. So,
[05:14] if I want to make the formula dynamic, I
[05:17] can put the elements there. I can say
[05:19] start date, I can say end date. Date has
[05:22] to be in month month day day yyyy
[05:24] format. So, 01 is month, 01 is day. And
[05:28] then 2021.
[05:30] And I can basically say equal to Google
[05:34] Finance
[05:36] and link these parameters. So, ticker,
[05:39] {comma} price, {comma} start date,
[05:42] {comma} end date, {comma} daily.
[05:45] And I close bracket, press enter.
[05:48] It'll basically throw out the data. I
[05:50] can do the same for indices, right? So,
[05:53] agar mujhe man lijiye is same data
[05:54] nikalna hai for Nifty 50,
[05:57] right? So, when I click on Nifty 50,
[05:59] just note carefully how the string has
[06:00] changed. Nifty 50 ka string is Nifty
[06:03] underscore 50 and exchange is index NSE.
[06:07] So, ye pura string mai yaha se copy kar
[06:09] sakta hu. I can copy this entire thing
[06:10] here.
[06:11] And I can basically put it here.
[06:14] And there's a small uh space there. I
[06:17] need to remove that space. Once I remove
[06:18] the space, it should ideally give me the
[06:20] data
[06:21] for uh that particular index starting
[06:24] from that day till here, right? So,
[06:26] that's your Nifty data starting from 1st
[06:29] Jan 2021 all the way up to down. So,
[06:32] index NSE would be this. If I want to
[06:35] check out, let's say uh the data for BSE
[06:38] 100,
[06:39] right? So, if you see BSE 100, then
[06:42] that's index bomb for Bombay Stock
[06:44] Exchange
[06:45] and BSE 100. So, I can basically copy
[06:48] this entire string once again.
[06:51] And paste it here.
[06:54] Right. And remember that there's a
[06:56] space. So, once I remove the space, the
[06:59] error kind of gets taken out and you'll
[07:00] get BSE 100 data. So, you can get the
[07:03] stock data. You can get the the index
[07:05] data, basically. And once you get that,
[07:08] then go and try and uh do any
[07:10] calculations. Like if you want to
[07:11] calculate beta, then this is where the
[07:13] data comes from. There are a lot of
[07:15] parameters that you can use. There is a
[07:17] link here where all these parameters are
[07:19] explained. So, I'm going to copy and put
[07:21] this link in the description of the
[07:22] video. You can check it out there. Uh
[07:25] but basically, if you just do a Google
[07:26] search for how to use Google Finance
[07:28] function, you'll get all these data
[07:29] points. And you'll get all these
[07:31] parameters. For example, what's the
[07:32] price, what is the high, what is the
[07:34] low, what is the volume. And uh you can
[07:36] get more data points, like what is the
[07:37] beta, directly, for example, right? So,
[07:40] let's say if instead of price, I say
[07:42] this to be high, then this will be the
[07:45] high point of the day during that
[07:47] particular day, right? And for example,
[07:50] if I go back to our previous data point,
[07:52] which is NSE {hyphen} INFY, NSE {colon}
[07:56] INFY, let's do that.
[07:59] And let's see what we get here. So, this
[08:01] will be the high price for Infosys that
[08:03] you will get over all that all those
[08:05] days, highest price at which it traded
[08:08] on that particular day. And if I say
[08:11] all,
[08:12] if I put all there in the attributes,
[08:15] then it'll give me the high, low, open,
[08:17] close, and volume of that day for that
[08:19] particular security. So, all of this
[08:22] data is kind of pulled out. You can use
[08:24] this data for your calculations if you
[08:25] want to. You can kind of derive data.
[08:28] This is where you get data for more than
[08:30] 1 year. If you need data for more than 1
[08:32] year, then you can pull out data from
[08:32] Google Finance.
[08:35] Different indices across the world
[08:37] indices across the world indices global
[08:38] stocks
[08:40] data you can get. You can go to the US
[08:42] and find out data for the US indices as
[08:44] well. If you want or stocks in the US as
[08:47] well. Any other geography as well. Those
[08:49] data points are available here. So,
[08:51] that's how you would use this particular
[08:53] function to pull out data for a larger
[08:56] period than 1 year. If you need data for
[08:58] less than 1 year, then NSE and BSE
[09:00] websites work fine. If you need data
[09:02] beyond that period, this is the free
[09:04] source where you can get all the data.
[09:06] The end data that is available. That's
[09:09] it in this particular video. If you like
[09:11] the video, please share it with your
[09:12] network. Do share in the comments your
[09:15] feedback about the video. And if you
[09:16] haven't subscribed to our channel as
[09:18] yet, please do so. Thank you.
