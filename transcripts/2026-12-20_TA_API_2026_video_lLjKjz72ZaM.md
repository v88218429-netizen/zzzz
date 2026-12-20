# Make Money With Claude? Designing PDF Trend Lab

- Source: https://www.youtube.com/watch?v=lLjKjz72ZaM
- Video ID: lLjKjz72ZaM
- Task ID: TA_API_2026
- Content type: video
- Author/channel: TheAIMartyr
- Duration: 10:25
- Discovery query: Google Trends alpha/CSV
- Transcript method: FreeTranscriptAPI
- Generated: 2026-12-20T19:59:54.421942+00:00

## Transcript

[00:00] You can just do other for the sake of this video Let's just do parenting
[00:03] and then just click generate ideas and in a few seconds PDF trend lab will
[00:08] generate ideas based on Problems.
[00:13] Okay, as you can see that problems and issues people are searching for a
[00:17] resolution to right now in real time online And that's why PDF trend lab
[00:23] is a crucial step of my process
[00:26] demoing a tool called PDF Trend Lab.
[00:31] Later in that video, one idea on screen shows about 18,500 searches a
[00:36] month and a score of 88 out of 100.
[00:38] I've been a software engineer for 10 years, so let's actually design it.
[00:42] Make money with Claude.
[00:43] Claude can help you build a tool
[00:46] this one.
[00:47] Whether a PDF makes money is up to buyers.
[00:50] So this is a tool like it designed from the public documentation and my
[00:55] own engineering.
[00:56] How hard is it to build one of these yourself?
[00:58] My estimate, screens, the database and the idea templates are all pretty
[01:02] easy.
[01:02] Importing search data correctly is going to be pretty moderate.
[01:06] And getting a search a month number out of a free Google Trends data is
[01:10] going to be pretty hard.
[01:11] Hosting for others is going to be moderate to hard.
[01:14] And it's Never finish.
[01:15] Let's prove backward from the result.
[01:18] For our made -up balcony watering idea, I want a one -page brief that
[01:22] tells me who it's for, what problem it solves, what evidence I have,
[01:25] and what I still need to check.
[01:27] That gives us basic requirements.
[01:29] First, suggest PDF ideas from problems that we enter.
[01:32] Second, attach dated search interest data.
[01:36] Third, keep that data separate from our own judgment.
[01:38] Fourth, turn it into an editable And fifth, show where every number is
[01:42] coming from.
[01:43] My version doesn't write the PDF, design it, sell it,
[01:46] deliver it, or find new buyers.
[01:48] It doesn't predict revenue or estimate search volume.
[01:51] Let's follow a fake balcony example.
[01:53] An app has four jobs.
[01:55] The screen is what you see the browser.
[01:57] The rules are in the backend, the templates, the import checks,
[02:00] the scoring.
[02:01] The memory is going to be in storage, a database, plus some files.
[02:04] And outside services are things you're going to use alongside the app,
[02:07] like Google Trends.
[02:08] On a laptop, the screen, the rules, and the stored data are all just one
[02:13] machine.
[02:14] On a website, they start splitting apart with network in between.
[02:16] Think of a that won't let you type a word into the number column.
[02:20] That's most of a database is.
[02:23] Tables rose with name columns that each hold one kind of thing linked
[02:27] together by IDs.
[02:28] Here's an idea table and an observation table.
[02:31] The rule I'm going to keep this entire video is observe data,
[02:35] generated ideas, and your own judgment each get their own column.
[02:38] The local design keeps all of it in one SQLite file.
[02:41] It's going to be opened by one program.
[02:42] The hosted design is going to use PostgreSQL,
[02:46] which is just a server that a lot of people can connect to at the same
[02:49] time.
[02:50] Is Claude helping you write the software, or is the finished software
[02:52] calling Claude every time someone uses it?
[02:55] Those are going to be two different bills.
[02:56] An API is a door that one program uses to ask another program for
[03:00] something.
[03:01] A key is the secret that proves your app is allowed to go through that
[03:05] door.
[03:05] It lives on a server and not in the browser because that's going to be
[03:09] exposed to people.
[03:11] And then tokens are the chunks of text that a model reads and writes and
[03:14] that's what you're going to be billed by.
[03:16] One, you work with Claude to write the code.
[03:18] The second, your app calls Cloud while people use it.
[03:21] It sends text through an API with your key and pays per token.
[03:24] A website might use a key to draft idea titles and brief wording from
[03:28] fields that you entered.
[03:30] Google Trends has its own 0 to 100 scale.
[03:32] What does that number measure?
[03:34] A 0 -100 index rescales the data, so the highest point in that download is
[03:39] 100.
[03:40] And everything else is relative to that.
[03:42] Say a park count visitors every week.
[03:45] Its busiest week had 412 visits the index that same week as 100.
[03:49] So the same week, different units, so an index shows shape up,
[03:53] down, or flat inside that one single download.
[03:56] two downloads are two rulers, each with its own hundred.
[04:00] On a laptop, one person on one machine, with no accounts, no hosted
[04:03] server, no AI model, and no key while it runs.
[04:07] The same inputs always give the same ideas.
[04:09] Evidence comes in by hand, your ratings and the data stay in separate
[04:12] panels, and your data stays on your computer until you export it.
[04:15] Cloud helps you write the code, and the finished app never calls it.
[04:19] Zero runtime fees.
[04:20] On one laptop, the screen and the rules are one Python program The memory
[04:24] is going to be one SQLite file plus a folder of the raw CSVs you import.
[04:29] Screens and database are pretty easy, but with no AI inside,
[04:33] where do the ideas come from?
[04:34] The creator's demos start with a click on generate ideas,
[04:37] four formats, a checklist, a worksheet, a planner, and a short guide.
[04:41] Time's up to five problems you typed in.
[04:43] That's up to 20 idea cards, each labeled a generated suggestion and all
[04:47] editable.
[04:48] For balcony growers, one card is a container watering planner.
[04:52] is the reading reader problem you typed.
[04:54] The generator just shovels it into different formats.
[04:57] So ideas are easy.
[04:58] Now we have a candidate.
[04:59] Can free Google Trends Data give you 18,500 searches a month?
[05:04] Not by itself.
[05:04] Google's own help page says Trends Data is a sample of searches scaled
[05:08] from 0 to 100.
[05:09] It's relative interests inside that one download.
[05:12] It's not monthly searches, and it isn't people ready to buy.
[05:16] In my design, you download the CSV yourself.
[05:18] The app previews it, checks it, and keeps the original file under its
[05:21] fingerprint, which is a hash, so you can tell later if the file changed.
[05:25] Google announced official trends API on July 2025 as an alpha for a
[05:30] limited number of testers.
[05:31] So the import stays manual.
[05:33] Importing the files correctly, it's going to be moderate work.
[05:36] A trend series is a 0 to 100 index from one export.
[05:39] On its own, an index can't be turned into account, so evidence is going to
[05:43] be hard, and that's the honest answer to the question from the start.
[05:46] So now two kinds of information sit on the card, your judgment and the
[05:49] search data.
[05:50] A comparison table wants one column to sort by, so if you refuse to
[05:53] combine them, what does the screen show?
[05:55] Two panels that never merge.
[05:57] The first is product fit, and it's your judgment.
[06:00] You rate three things from 0 to 4.
[06:01] How specific the problem is, how well it works as a PDF, and whether you
[06:05] can write it.
[06:05] Every rating needs a written reason.
[06:08] The first two count doubled the third.
[06:10] Rate them four, three, and two, and you get 80 out of 100.
[06:13] The second panel is what the data did.
[06:15] Take the last 16 full weeks, leaving out any unfinished week.
[06:19] Average the first eight and the last eight to see which way it's heading.
[06:22] Remember the 88.
[06:24] I can't see how that score was calculated from the clip, so in my design,
[06:27] I show an 80 based on your ratings with the reasons beside it and a plus
[06:32] 10 from the trend data.
[06:33] Scoring is pretty easy to code.
[06:35] the reader would be someone with containers on a balcony.
[06:38] The problems watering is easy to get wrong.
[06:40] Evidence would be one trends export shape only with no counts.
[06:45] What's still unknown is what growers do today.
[06:47] So the next question would be, would a balcony grower pay for this planner
[06:50] instead of using a free checklist?
[06:52] But what if your partner needs it or you want to sell access?
[06:54] So copy that SQLite file onto a server, and it doesn't solve what a
[06:58] website needs.
[06:59] Hosting changes who can get it.
[07:01] What happens when two people edit at once, whether the data survives a
[07:03] restart, and who gets to call it when it breaks?
[07:06] The same four jobs move online.
[07:08] Django, which is a toolkit for building websites, runs over secure
[07:11] connection.
[07:12] Django 5.2 gets security fixes through April 2028.
[07:16] The records would live in a hosted Postgres SQL database and a CSV files
[07:20] and private storage.
[07:21] The idea template scores and import checks stay the same,
[07:25] The five requirements still apply.
[07:26] What changes are the guarantees we got for free on a laptop?
[07:29] One user, local only data, and no AI calls while the app runs.
[07:33] Add in a spending limit if call drafts idea titles are brief wording and
[07:36] billing and support if you sell access.
[07:38] On a website, people log in and the site has to remember they are and what
[07:42] they're allowed to see.
[07:42] Say two people use the hosted version.
[07:44] What stops the second person from opening the first person's research?
[07:47] An organization is the team account, it has members and workspaces and a
[07:52] workspaces separate research area.
[07:54] Each member is an owner and editor or viewer.
[07:57] Every time someone views, changes or downloads something,
[07:59] the site checks, they're allowed to and the code scopes every query to the
[08:03] organization on and not just the screen.
[08:07] So files stay private.
[08:08] Once the website checks permission, it gives you a download link that
[08:10] expires, let's just say 60 seconds after.
[08:13] And if your teammate changes something while you're editing,
[08:15] the site rejects your old version instead of erasing their work.
[08:18] Accounts and permissions are moderate work.
[08:20] So now that there's a server, you could put an AI inside it,
[08:23] should you?
[08:24] optional AI adds a usage -based model bill.
[08:27] So here, Claude drafts idea, titles, and brief wording from the files you
[08:30] entered.
[08:30] not going to touch the trend data, citations, or our ratings.
[08:34] The key lives on the server and you press generate and see exactly what
[08:38] gets sent.
[08:39] So drafts come back labeled as AI generated and they're checked Before the
[08:42] site sends a to Claude, it reserves room in the budget for that request.
[08:47] Once the budget is spent or reserve new AI requests stop so the original
[08:51] templates still need to work.
[08:52] Templates have no model fee, rate.
[08:54] So optional AI is pretty moderate work.
[08:56] Handling the budget and failed request is the hard part.
[08:59] A website is going to be a monthly bill and a job even with zero users.
[09:02] So running it means testing changes on a separate copy of the site before
[09:06] users see them.
[09:07] Backing up the records and files
[09:08] and checking every month that the backup can be restored.
[09:10] My estimate is a planning allowance of roughly $15 to $70 a month,
[09:15] excluding labor, AI, and taxes.
[09:18] zero a month on the laptop for it's roughly $15 to $70 hosted.
[09:22] Using the site for your own PDFs and selling access to the site are two
[09:25] different businesses.
[09:26] Selling PDFs needs a storefront, and you don't add billing to the app at
[09:30] all.
[09:31] So building it, moderate.
[09:32] Running it, a job that doesn't end, So how hard is it?
[09:35] Building the system yourself is the manageable part.
[09:38] Honest evidence is the hard part.
[09:40] Both designs the requirements on paper.
[09:42] Nothing was built or tested, and the PDF is still your job,
[09:45] writing it, selling it, and finding the buyers.
[09:47] So make money with Claude.
[09:49] Claude helps with the build, most where the job is well defined.
[09:52] If you're picking a PDF idea, think of three things.
[09:55] Before you trust any idea score, ask what part was observed,
[09:57] what part was generated, and which part is someone's opinion.
[10:00] Export one Google Trends CSV for your idea and read it as a trendline,
[10:04] not a search account.
[10:05] And before writing the PDF, write down your own version of that buyer's
[10:10] Why would someone
[10:11] from?
[10:11] choose your PDF over theirs?
