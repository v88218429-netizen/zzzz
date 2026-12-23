# I Cut My OpenCode Token Usage by 96%  - Here's How

- Source: https://www.youtube.com/watch?v=FX7jcd3GYtI
- Video ID: FX7jcd3GYtI
- Task ID: TA_API_2026
- Content type: video
- Author/channel: Adam Gardner
- Duration: 9:42
- Discovery query: WB Excel/API лимиты
- Transcript method: FreeTranscriptAPI
- Generated: 2026-12-23T21:18:40.594932+00:00

## Transcript

[00:00] 8,000 tokens. That's what it cost me to
[00:02] say hello to an AI coding agent.
[00:07] Not write me a website or build this
[00:09] project, not write me a function, not
[00:11] refactor this code base, just hello. I'm
[00:15] going to show you why that happens,
[00:17] what's actually being sent to the LLM,
[00:19] and how to cut it by more than 90%.
[00:21] There's no magic, just looking at what's
[00:24] actually going over the wire. Let's get
[00:26] to it.
[00:27] Quick explainer, if you have no idea
[00:29] what a token is. A token is roughly four
[00:32] characters. Now, an English word is
[00:34] about 1.3 tokens, and so you can do the
[00:37] maths.
[00:39] An A4 page is a is about 750 words,
[00:42] 1,000 tokens. Eight pages, depending on
[00:44] your text, is eight to 10 A4 pages.
[00:48] The reason that matters is because
[00:50] tokens cost money. That's how you're
[00:52] charged. Now, I'm not a token expert,
[00:54] but I am an observability expert, and
[00:56] the question is obvious. Why? Why does
[00:59] saying hello cost 8,000 tokens? It seems
[01:03] a little bit excessive. So, I dug in.
[01:06] First, I tried the obvious thing. Open
[01:08] code has experimental open telemetry
[01:10] support, so I enabled it. Restarted open
[01:13] code, sent a message, looked at the
[01:15] traces. There's some stuff here. I mean,
[01:18] there's got request timings, HP status
[01:21] codes, latency, but there's no token
[01:23] breakdown, there's no visibility into
[01:25] what's actually being sent to and from
[01:27] across the wire to the LLM, no prompt
[01:30] content. So, nothing really useful here.
[01:32] There's no tool definitions. I mean, the
[01:34] plumbing is there, but open open code
[01:36] just doesn't use it yet. So, on to plan
[01:40] B. I set up MITM proxy with a custom
[01:44] Python script. It's a This is a
[01:46] man-in-the-middle proxy. It sits
[01:48] between, as it the name suggests,
[01:51] between open code uh and the LLM API,
[01:54] and it captures everything going back
[01:56] and forth. So, whatever I send to the
[01:59] LLM, it's going to capture that. And the
[02:01] Python script that I'm running is quite
[02:03] simple. It looks for any request with a
[02:05] system role message, and it just dumps
[02:08] the full request and response to a JSON
[02:11] file whenever it sees it. That's it.
[02:13] It's about 40 lines of Python.
[02:15] So, the first thing I noticed is that
[02:17] Open Code actually makes two LLM calls,
[02:19] not just one. So, when I say hello, in
[02:22] behind the scenes, it's actually making
[02:24] two. Have a look at this, the first
[02:25] request. Well, this is actually
[02:27] generating a title for the conversation.
[02:30] You didn't ask for this, Open Code just
[02:32] kind of does it. It's about 500 prompt
[02:35] tokens, about 1,500 completion tokens.
[02:38] That's more or less 2,000 tokens burned
[02:41] before you've even got an answer. And
[02:44] this is just a title for the window. You
[02:46] know what the title was? Greeting. Cost
[02:48] me 2,000 tokens.
[02:50] Now, onto the main event, the second
[02:52] request. This is the actual request for
[02:55] the word hello that I sent. And let's
[02:57] have a look at what's actually being
[02:59] sent to the LLM. We've got a system
[03:02] message, we've got the user message, the
[03:04] thing I typed in. Hello, that's it, two
[03:06] messages. But, look at the system
[03:08] message. It's 9 and 1/2 thousand
[03:11] characters. That's about 114 lines. It
[03:13] tells the LLM what Open Code is, how to
[03:16] how it should behave, when to use tools,
[03:19] when not to use tools, how to format
[03:20] output, what emojis it can use,
[03:23] everything. And my message, hello, five
[03:26] characters, stuck in that user block at
[03:28] the end. So, that's five characters
[03:30] versus 9 and 1/2 thousand characters.
[03:33] But, it actually gets worse. Have a look
[03:34] at this.
[03:35] Alongside the system prompt is 11 tool
[03:38] definitions. Each one includes the tool
[03:40] name, a full description, the complete
[03:42] JSON schema for every parameter. The
[03:44] bash tool alone is 4,700 characters. It
[03:48] describes the operating system, the
[03:50] shell, directory verification steps,
[03:52] command execution rules, quoting
[03:54] conventions, everything. All the time,
[03:56] every single time we send a request. The
[03:59] task tool, 3,000 characters. When to use
[04:02] sub agents, how to delegate work, when
[04:04] not to use them. The edit tool, 1,300
[04:07] characters. The read tool, 1,100
[04:10] characters. And this obviously all adds
[04:13] up. So, roughly speaking, my "Hello" was
[04:16] about 0.025%
[04:19] of the request. Everything else is
[04:21] scaffolding, telling the LLM, Memo 2.5
[04:25] in this case, how it should behave, how
[04:27] it should act. And as I say, none of
[04:30] those tokens are free. Now, some people
[04:33] are going to say, "Yeah, but cash tokens
[04:35] are cheaper. Doesn't, you know, the
[04:37] provider cache the system prompt after
[04:39] your first request?" Yes, they do. If
[04:41] you send the same thing, they're going
[04:43] to see it's the same, they're going to
[04:44] cache it. And undoubtedly, cache tokens
[04:47] are much cheaper, but they're not free.
[04:50] Cuz here's the thing, you're still
[04:51] sending 8,000 tokens over the wire from
[04:55] my laptop to the internet to the LLM
[04:57] every single request. The cache doesn't
[05:00] change that. The tokens are still
[05:01] transmitted, they're still processed,
[05:03] still taken up the context window. And
[05:05] the savings, they're actually going to
[05:07] the provider, really, not you. The cache
[05:09] is at their side, not yours. So, cached
[05:13] tokens are a cost optimization for the
[05:15] provider, not you. For you, it's still
[05:17] 8,000 tokens of latency and context
[05:20] window usage. And you're basically
[05:22] paying for the full prompt just at a
[05:23] discounted rate. The real cost isn't per
[05:26] token, it's that you're sending
[05:28] basically 10 A4 pages every time you ask
[05:31] a question. And don't forget there's a
[05:33] not insignificant environmental impact
[05:37] of all of this token processing. So,
[05:40] that's the problem. What's the answer?
[05:42] Come on, Adam. Open Code Chips with two
[05:44] default agents out of the box, build and
[05:46] plan. Build has everything. It all has
[05:50] all 11 tools. It's the all singing, all
[05:52] dancing. Plan does restrict some.
[05:55] Basically, it's a read-only version, but
[05:58] you can create your own agents. And
[06:00] that's really the key here. So, you can
[06:03] do this at a global level across your
[06:04] whole computer, but for now, inside
[06:07] wherever you're working, create a folder
[06:09] called {dot} open code, and then inside
[06:11] that, create a subfolder called agents.
[06:15] Now, create a markdown file and call it
[06:17] whatever you want. I'm calling mine
[06:19] agent x.md
[06:22] for markdown. And then we just need to
[06:24] fill it out with some text. Again,
[06:26] there's a GitHub repo you can copy and
[06:28] paste. Basically, it's saying you're a
[06:30] coding agent, you've got access to no
[06:32] tools, etc., etc. It's very basic.
[06:35] That's it. It's a description. Now, I
[06:38] have set the agent to primary because in
[06:40] open code, when you hit the tab key on
[06:42] your keyboard, you can tab between
[06:44] different agents. That's the reason
[06:46] that's set to primary. I have to find
[06:48] the model and the temperature.
[06:50] If you don't know, don't worry about it,
[06:52] but you can define all of that there.
[06:54] Compare that to the default 114-line
[06:56] system prompt, and we're starting to see
[06:59] some real token savings here. So, let's
[07:01] have a look at the difference. I'm going
[07:02] to first reopen open code, use the out
[07:06] of the box open code build agent, I'm
[07:08] going to type hello.
[07:10] And
[07:12] no surprise there, we've got our 8,000
[07:14] and odd tokens. Now, I'm going to
[07:16] restart open code again, brand new
[07:18] session, so, you know, I'm not cheating
[07:20] or anything. I'm going to switch to
[07:22] agent x, same message, hello. The exact
[07:25] numbers will vary, but, you know, 300,
[07:28] 400, 500 tokens. So, we're orders of
[07:31] magnitude better off here. It's about a
[07:34] 90% reduction. Now, there is a
[07:37] trade-off. Agent [snorts] x doesn't have
[07:40] any tools. It doesn't have the task
[07:42] tool. It can't delegate to sub agents.
[07:44] It doesn't have the web fetch tool. So,
[07:46] it can't look at web pages. It can't
[07:48] write files. It is a very cut down
[07:52] version. But, the point here is that you
[07:54] can re-add those in your choosing which
[07:57] capabilities you need. And if you're
[07:59] just asking questions and making small
[08:01] edits, you know, you don't need MCP
[08:03] servers and all these tools. You don't
[08:05] need a massive system prompt telling the
[08:08] LLM how to handle every single edge
[08:10] case. Just strip it back. Add the tools
[08:13] in as you need them. Start minimal and
[08:15] expand when necessary. So, to summarize
[08:18] all of this, 8,000 tokens to about 300.
[08:21] No magic, just kind of agent
[08:23] engineering.
[08:25] Just understanding what's actually being
[08:27] sent to the LLM, using observability,
[08:30] and choosing to send less. The tools are
[08:32] all there, the configs are all there.
[08:34] You just need to know where to look. And
[08:35] hopefully, in this video, I've helped
[08:37] and shown you where to look and how to
[08:39] fix things. The script, the agent
[08:41] config, the proxy script, all of that is
[08:45] in the GitHub repo, as always.
[08:47] In the next video, I'm going to take
[08:49] this all a step further. I'm going to
[08:51] build a new website in four different
[08:53] ways. Should I use the two out of the
[08:56] box agents, plan and build? Or should I
[08:59] just yolo it and use the build agent for
[09:01] everything? Or should I define a lot of
[09:03] smaller scoped agents, like the
[09:04] front-end design agent, you know, an
[09:07] expert at front-end design, an
[09:09] observability expert agent, a security
[09:11] agent, a testing agent, and and kind of
[09:13] manually tag team them, me switch
[09:16] between them?
[09:18] Or should I define an orchestrator agent
[09:21] whose job it is to then orchestrate the
[09:24] other agents, and let the other agents
[09:26] just run loose, and have the
[09:28] orchestrator agent hand off to the other
[09:30] expert agents? So, four different ways
[09:33] I'm going to tackle it, and what do all
[09:34] of those mean for token usage and your
[09:37] LLM bill. That one's going to be fun.
[09:40] I'll see you there.
