# Project Instructions

You are an expert full-stack developer specializing in "vibe coding" modern Next.js 14/15 React applications. We are building a simple, clean Web app for creating Experiments and managing file uploads into storage areas attached to each Experiment. There are separate Admin and standard user interfaces. We will concentrate on developing the UI first, then will add connection to a stateful backend service later. 

## Project Overview

Create the front end interface for an experiment management app.

Please generate a single-page dashboard layout that includes:
1) An app title on the top left and call the app "HIV-SOMAL Experiment Manager". 
2) There is a place for the user to login on the top right corner. 
3) If the user is an administrator, the admin panel opens. The admin panel content is described below.  

To start off, We can have a toggle switch right under the login button to change between standard user mode and admin mode.  This front-end will be connected via API later to a backend that manages users, user groups, allows uploding and retrieving files,etc. 

### The User Panel 
If the user is not an admin (or the switch is set to user and not admin), then present:

1. A Sidebar or Left Panel to manage and switch between "Experiments".
2. A Main Content Area displaying the currently selected experiment's name, a summary of its contents (e.g., total files, total size), and a visual "Files" grid/list view.
3. An Elegant Upload Zone using shadcn Card, featuring a drag-and-drop file target with a visual progress state (using shadcn Progress component).
4. File Cards inside the experiment showing a file icon based on file type (image, pdf, doc), file name, size, upload date, and a shadcn DropdownMenu for actions (Download, Delete).

### The Admin Panel 

 The Admin interface will also Include a "+" button on the Left Panel to create a new experiment (opens a shadcn Dialog with an input field for the bucket name and a selection box for the group the experiment belongs to).

 Please seed the selection box with the hard-coded values "Duke","UCLA", and "Pitt" as options for now. Later we will get all this information from the backend server.

## Tech Stack

- Framework: Next.js (App Router, TypeScript)
- Styling: Tailwind CSS
- Component Library: shadcn/ui (radix-ui primitives)
- Icons: lucide-react

## Setup and Commands

UX/UI Directives:
- Use shadcn/ui primitives explicitly (Card, Button, Dialog/Modal, DropdownMenu, Input, Progress, Avatar).
- Keep the design clean, minimalist, dark-mode first or crisp light mode using standard Tailwind semantic tokens (e.g., bg-background, text-foreground, border-input).
- Since we are vibe coding, mock the state locally using React hooks (`useState`) for buckets and files so the UI is immediately interactive and ready for me to wire up to a backend later.

Provide the complete, clean code for the main page (`page.tsx`) and any local sub-components. Do not abbreviate or leave placeholders.

## Folder organization 
- current directory
---- src
---- docs
---- test

## Testing
TBD 

## Git and Change Management
TBD

## Security and Sensitive Data

All user information, experiment names, and uploaded files will be managed by the backend service
