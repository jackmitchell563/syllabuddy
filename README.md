<img src="static/icon-128.png" width="96" alt="">

# Syllabuddy

A Chrome extension for USC Brightspace. It reads each course's syllabus and shows where you stand: your grade so far, what you need on what's left, and what's coming up.

## Install

No build step. It takes about a minute.

1. **Download** [syllabuddy.zip](https://github.com/jackmitchell563/syllabuddy/raw/main/releases/syllabuddy.zip). This link always gives the newest version.
2. **Unzip it.** You get a folder named `syllabuddy`. Put it somewhere it can stay, such as Documents; Chrome loads the extension from that folder every time it starts, so don't delete it.
3. In Chrome, open `chrome://extensions` (or the menu → Extensions → Manage Extensions).
4. Turn on **Developer mode** (top right).
5. Click **Load unpacked** and choose the `syllabuddy` folder: the one that has `manifest.json` directly inside it.

Syllabuddy now shows in the Extensions menu (the puzzle piece). Pin it to keep it in the toolbar.

## Set up

1. Click the Syllabuddy icon and turn on **On for Brightspace**.
2. Click the gear to open settings, pick an AI provider, and **paste an API key.** The settings page links to where each provider gives you one. Syllabuddy uses the key to read your syllabi; it is stored only in your browser.
3. Open [Brightspace](https://brightspace.usc.edu) and **go to a course's Grades page, then upload that courses syllabus**. Your home page gets a "Coming up" list, and each course's Grades page gets your current grade letter and an agent to simulate grade scenarios.

To run without a key, choose **Local model** in settings and point it at Ollama or LM Studio.

## Update

Download the zip again, unzip it over the old folder (replace the files), then click the reload arrow on Syllabuddy's card at `chrome://extensions`. Your courses and settings are kept.

## Privacy

Syllabuddy has no server, and your scores never leave your browser. The syllabus text, announcements, assignment names, and the questions you type are sent to the AI provider you chose, and nowhere else.
