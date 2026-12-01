# Load Tracker Integration Guide

Web version: [Load Tracker Integration Guide](https://claude.ai/artifact/4wcNuVWoZbzQJjtns2b626) (viewers need to be given access)

Keep the tracker's screen as it is. Replace its small backend with five C# endpoints that call your SDK. Put your own sign-in in front, then move the saved sessions over.

This works because the screen never touches the database. It only sends and receives JSON at five web addresses, so any system that answers at those addresses can sit behind it.

**This has been tried.** A C# backend with an in-memory store served the existing screen with no changes to it, and passed the app's API test and a browser test (26 checks, at phone and desktop sizes). It ran on .NET 5, the SDK available on the test machine. It has not been tested with .NET 10, .NET Framework, IIS, SQL Server, your sign-in or your SDK.

## Contents

- [What the app is today](#what-the-app-is-today)
- [Ways to integrate it](#ways-to-integrate-it)
- [Decide these first](#decide-these-first)
- [Step by step](#step-by-step)
- [The API contract](#the-api-contract)
- [Known limits to plan for](#known-limits-to-plan-for)
- [Once it is connected](#once-it-is-connected)
- [Tested C# code](#tested-c-code)

## What the app is today

A loading tracker for phones, tablets and desktops. Users record pallet loads for MT and KCK, list items to send, add notes, and save named sessions that every device can see.

| Part | Today | After integration |
| --- | --- | --- |
| Screen | React and TypeScript, built to static HTML, CSS and JavaScript | The same files, served by your web application |
| API | Five endpoints in Node and Express | The same five endpoints in C# |
| Storage | PostgreSQL, one table with each session stored as JSON | Your SDK or database |
| Sign-in | None. Anyone with the link can save, import and delete | Your existing sign-in and roles |
| Hosting | Replit | Your servers or cloud |
| Draft in progress | Kept in each device's browser | No change needed |

## Ways to integrate it

| Option | What your team does | Relative effort | Best when |
| --- | --- | --- | --- |
| Read the data only | Call `GET /api/sessions` from your system. Access control has to be added first | Smallest | You only need reports |
| Host it as it is | Run Node and PostgreSQL internally, behind your sign-in | Small | It can stay a separate tool |
| **Keep the screen, C# backend (recommended)** | Write five endpoints and connect them to your SDK | Medium | It should be part of your system without retraining users |
| Rebuild it natively | Rewrite the screen in your own UI framework | Largest | Your standards rule out a React screen |

The recommended option does not close off a rebuild. The endpoints can stay while the screen is replaced later. For a system that is not .NET, follow the same steps and write the endpoints in that system's language.

## Decide these first

- **Which .NET?** See the table below.
- **What does the SDK target, and what does it expose?** Can it save and read records, look up items and identify the user?
- **Where does the data belong?** New tables, or existing load, shipment or inventory records?
- **Does saving a session change inventory?** Today it only records a load. If it should post transactions, that needs its own design.
- **Do phones reach it?** Over company Wi-Fi, VPN or the internet? It is used on an iPhone today.
- **What do the numbers mean?** Agree the weight unit, whether Item Qty is per row or per pallet, and what a row with no weight or no pallets represents.
- **Who owns and supports it?** Settle code ownership, licensing, support and who approves changes.

| If you use | Then |
| --- | --- |
| .NET 10 | Use ASP.NET Core controllers. Long-term support runs to [November 2028](https://devblogs.microsoft.com/dotnet/announcing-dotnet-10/) |
| .NET 8 or 9 | The same code should carry over, but [both left support on November 10, 2026](https://devblogs.microsoft.com/dotnet/dotnet-8-9-end-of-support/). Plan to move to .NET 10 |
| .NET Framework 4.8 / 4.8.1 | Use Web API 2 controllers, and plain classes in place of records. [Support follows the Windows version](https://learn.microsoft.com/en-us/lifecycle/faq/dotnet-framework) |
| An SDK built for .NET Framework only | Host these endpoints on .NET Framework too. The alternative is a small .NET Framework service in front of the SDK |
| An SDK built for .NET Standard 2.0 | It can be used from either .NET 10 or .NET Framework 4.8 |

## Step by step

### 1. Bring the code in house

Copy the repository into a private company repository. Build it on a supported Node version such as 24. The current hosting configuration names Node 20, which [is past end of life](https://nodejs.org/en/about/eol). With the recommended option, Node is only needed to build the screen and run the API test.

```sh
npm ci
npm run check
npm run build
```

**Done when:** the build produces `dist/public`.

### 2. Build the five endpoints with temporary storage

Add a controller to your application and start with an in-memory store. This proves the screen and API work together before the SDK is involved. The complete code that was tested is at the [end of this guide](#tested-c-code).

macOS or Linux:

```sh
TEST_BASE_URL=https://your-dev-server node scripts/test-sessions.mjs
```

Windows PowerShell:

```powershell
$env:TEST_BASE_URL = "https://your-dev-server"
node scripts/test-sessions.mjs
```

The test makes and removes one session, so use a development server. Run it before sign-in is turned on, or extend it to sign in.

**Done when:** the existing API test passes against the C# endpoints.

### 3. Serve the screen

Copy `dist/public` into `wwwroot`. Serve it as static files, with unknown pages falling back to `index.html`.

- Serve the screen and API from the same address, so no cross-origin setup is needed.
- The screen expects to be at the root of its site. To run it under a path such as `/load-tracker`, set Vite's `base` and change the `/api` paths in `inventory-tracker.tsx`.
- Fonts load from Google. Host them locally if your network blocks outside sites.

**Done when:** a user can save, load and delete a session on a phone and a desktop.

### 4. Connect your SDK

The controller depends on one interface with five methods. Write one class that implements it using your SDK. Nothing else needs to know the SDK exists.

```csharp
public interface ILoadSessionStore
{
    Task<IReadOnlyList<StoredSession>> ListAsync();
    Task<StoredSession> CreateAsync(string name, LoadSession data);
    Task<StoredSession?> UpdateAsync(Guid id, string name, LoadSession data);
    Task<bool> DeleteAsync(Guid id);
    Task ImportAsync(bool replaceAll, IReadOnlyList<LoadSession> sessions);
}
```

A straightforward way to store it, if the SDK has no matching records:

| Table | Columns |
| --- | --- |
| LoadSession | Id, client session ID (unique), name, saved at, created and updated times, created and updated by |
| LoadLine | Session, section (Loaded MT, Loaded KCK, Send MT, Send KCK, Misc), position, row ID, EDI, pallet weight, item quantity, pallet count |
| LoadNote | Session, position, row ID, text |

- Pallet weight and item quantity arrive as text and can be blank. Keep blank separate from zero.
- The browser builds its session ID from the clock and a counter, so two devices could produce the same one. A repeated ID returns the first session and does not save the second. Change the screen to generate GUIDs, and enforce uniqueness in storage.
- Replace must delete and insert in one transaction.

**Done when:** the same API test passes with the SDK store, and data survives a restart.

### 5. Add sign-in, roles and an audit trail

Protect every endpoint, as well as the page. Suggested permissions:

| Action | Who |
| --- | --- |
| View, load and export | Department users |
| Save a session | Department users |
| Delete a session | Creator or supervisor |
| Import (merge or replace) | Administrator only. Replace deletes every shared session |

- Take the user's identity from the sign-in on the server, never from the JSON.
- Return 401 from the API when a sign-in expires, so a login page is not returned where the screen expects JSON.
- With cookie or Windows sign-in, add cross-site request protection.
- Repeat the business checks on the server. The EDI and whole-number rules currently run only in the browser.
- Record who saved, deleted or imported, and when.

**Done when:** a signed-out request is refused at every endpoint, and a normal user cannot import.

### 6. Move the existing data

1. Pick a cutover time and ask users to stop saving in the old app.
2. Finish or store any drafts. They exist only on each device and do not move by themselves.
3. Use **Export** in the old app, and keep that file as the backup.
4. In the new, empty system use **Import** with **Replace current data**.
5. Compare the session count, then pallet and weight totals on several sessions.

**Done when:** the counts and totals match the old app.

### 7. Pilot, switch over and retire the old app

Pilot with a few users on real loads. Then move everyone, update home screen icons to the new address, confirm backups can be restored, and shut the old app down so there is only one copy of the data.

**Done when:** the department uses only the new address, and the old one is off.

## The API contract

JSON property names are camelCase. Request and response shapes are in the code below.

| Request | Purpose | Success | Failure |
| --- | --- | --- | --- |
| `GET /api/sessions` | List all sessions, newest update first. Must not be cached | 200 | |
| `POST /api/sessions` | Save a session. A repeated `sessionId` returns the existing one | 201 | 400 |
| `PUT /api/sessions/{id}` | Update a session. The screen does not use this yet | 200 | 400, 404 |
| `DELETE /api/sessions/{id}` | Delete a session | 204 | 400, 404 |
| `PUT /api/inventory/backup` | Import, with mode `merge` or `replace`. Allows up to 22 MB | 204 | 400 |

## Known limits to plan for

- **Growth:** every open screen downloads every session in full, every 10 seconds. Add paging or a summary list before history gets large.
- **Item checking:** EDI values are free text and are not checked against an item list.
- **Simultaneous edits:** there is no conflict check on updates. Add a version number before letting users edit saved sessions.
- **Offline:** drafts stay in the browser, but saving needs a connection.
- **Automated tests:** the repository contains one API test. Add coverage for the browser and business rules.

## Once it is connected

These become possible after the basics are in place, and each should be a separate decision:

- Look up and validate items by EDI, filling in weights from your item records.
- Show the current request lists beside Send to MT and Send to KCK, which track items requested manually.
- Produce a bill of lading from a saved load.

## Tested C# code

This is the code that passed the 26 checks. It is a starting point and has no sign-in or permanent storage. `MemoryStore` is the part your SDK class replaces.

<details>
<summary>Project file</summary>

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net5.0</TargetFramework>
    <Nullable>enable</Nullable>
  </PropertyGroup>
</Project>
```

</details>

<details>
<summary>Startup code (Program.cs)</summary>

```csharp
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

Host.CreateDefaultBuilder(args).ConfigureWebHostDefaults(web => web
    .ConfigureServices(s => { s.AddControllers(); s.AddSingleton<ILoadSessionStore, MemoryStore>(); })
    .Configure(app =>
    {
        app.UseDefaultFiles();
        app.UseStaticFiles();
        app.UseRouting();
        app.UseEndpoints(e => { e.MapControllers(); e.MapFallbackToFile("index.html"); });
    })).Build().Run();
```

</details>

<details>
<summary>Controller, data types, validation and temporary store (Api.cs)</summary>

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;

[ApiController]
[Route("api")]
public class LoadSessionsController : ControllerBase
{
    readonly ILoadSessionStore store;
    public LoadSessionsController(ILoadSessionStore store) => this.store = store;

    [HttpGet("sessions")]
    public async Task<IActionResult> List()
    {
        Response.Headers["Cache-Control"] = "no-store";
        return Ok(await store.ListAsync());
    }

    [HttpPost("sessions")]
    public async Task<IActionResult> Create(SaveRequest body)
    {
        if (!Rules.Valid(body)) return BadRequest();
        return StatusCode(201, await store.CreateAsync(body.Name.Trim(), body.Data));
    }

    [HttpPut("sessions/{id}")]
    public async Task<IActionResult> Update(string id, SaveRequest body)
    {
        if (!Guid.TryParse(id, out var key) || !Rules.Valid(body)) return BadRequest();
        var saved = await store.UpdateAsync(key, body.Name.Trim(), body.Data);
        return saved is null ? NotFound() : Ok(saved);
    }

    [HttpDelete("sessions/{id}")]
    public async Task<IActionResult> Delete(string id)
    {
        if (!Guid.TryParse(id, out var key)) return BadRequest();
        return await store.DeleteAsync(key) ? NoContent() : NotFound();
    }

    [HttpPut("inventory/backup")]
    [RequestSizeLimit(22 * 1024 * 1024)]
    public async Task<IActionResult> Import(BackupRequest body)
    {
        if (!Rules.ValidBackup(body)) return BadRequest();
        await store.ImportAsync(body.Mode == "replace", body.Sessions);
        return NoContent();
    }
}

public interface ILoadSessionStore
{
    Task<IReadOnlyList<StoredSession>> ListAsync();
    Task<StoredSession> CreateAsync(string name, LoadSession data);
    Task<StoredSession?> UpdateAsync(Guid id, string name, LoadSession data);
    Task<bool> DeleteAsync(Guid id);
    Task ImportAsync(bool replaceAll, IReadOnlyList<LoadSession> sessions);
}

public record PalletRow(string Id, string Edi, string PalletWeight, string ItemQty, int TotalPallets);
public record ItemRow(string Id, string Edi, string ItemQty);
public record NoteRow(string Id, string Text);

public record LoadState(string SessionName,
    List<PalletRow> MtPalletRows, List<PalletRow> KckPalletRows,
    List<ItemRow> MtRows, List<ItemRow> KckRows, List<ItemRow> MiscRows,
    List<NoteRow> NoteRows);

public record LoadSession(string SessionName,
    List<PalletRow> MtPalletRows, List<PalletRow> KckPalletRows,
    List<ItemRow> MtRows, List<ItemRow> KckRows, List<ItemRow> MiscRows,
    List<NoteRow> NoteRows, string SessionId, string SavedAt)
    : LoadState(SessionName, MtPalletRows, KckPalletRows, MtRows, KckRows, MiscRows, NoteRows);

public record StoredSession(Guid Id, string Name, LoadSession Data, string CreatedAt, string UpdatedAt);
public record SaveRequest(string Name, LoadSession Data);
public record BackupRequest(string Mode, LoadState CurrentState, List<LoadSession> Sessions);

public static class Rules
{
    static bool Text(string? s, int max) => s is not null && s.Length <= max;
    static bool Id(string? s) => s is { Length: > 0 and <= 120 };
    static bool Pallets(List<PalletRow>? r) => r is { Count: <= 500 } && r.All(x => x is not null && Id(x.Id)
        && Text(x.Edi, 500) && Text(x.PalletWeight, 100) && Text(x.ItemQty, 100)
        && x.TotalPallets is >= 0 and <= 1_000_000);
    static bool Items(List<ItemRow>? r) => r is { Count: <= 500 } && r.All(x => x is not null && Id(x.Id)
        && Text(x.Edi, 500) && Text(x.ItemQty, 100));

    public static bool ValidState(LoadState? s) => s is not null && Text(s.SessionName, 200)
        && Pallets(s.MtPalletRows) && Pallets(s.KckPalletRows)
        && Items(s.MtRows) && Items(s.KckRows) && Items(s.MiscRows)
        && s.NoteRows is { Count: <= 500 } && s.NoteRows.All(n => n is not null && Id(n.Id) && Text(n.Text, 10_000));

    public static bool ValidSession(LoadSession? s) =>
        ValidState(s) && Id(s!.SessionId) && DateTimeOffset.TryParse(s.SavedAt, out _);

    public static bool Valid(SaveRequest? r) =>
        r?.Name?.Trim() is { Length: > 0 and <= 200 } && ValidSession(r!.Data);

    public static bool ValidBackup(BackupRequest? b) =>
        b?.Sessions is { Count: <= 5000 } && (b!.Mode == "replace" || b.Mode == "merge")
        && ValidState(b.CurrentState) && b.Sessions.All(ValidSession)
        && b.Sessions.Select(s => s.SessionId).Distinct().Count() == b.Sessions.Count;
}

// Test stand-in. The real one calls the company's SDK.
public class MemoryStore : ILoadSessionStore
{
    readonly List<StoredSession> rows = new();
    static string Iso(DateTimeOffset t) => t.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'");
    static string Now() => Iso(DateTimeOffset.UtcNow);

    public Task<IReadOnlyList<StoredSession>> ListAsync()
    {
        lock (rows) return Task.FromResult<IReadOnlyList<StoredSession>>(rows.OrderByDescending(r => r.UpdatedAt).ToList());
    }

    public Task<StoredSession> CreateAsync(string name, LoadSession data)
    {
        lock (rows)
        {
            var row = rows.Find(r => r.Data.SessionId == data.SessionId);
            if (row is null)
            {
                row = new StoredSession(Guid.NewGuid(), name, data with { SessionName = name }, Now(), Now());
                rows.Add(row);
            }
            return Task.FromResult(row);
        }
    }

    public Task<StoredSession?> UpdateAsync(Guid id, string name, LoadSession data)
    {
        lock (rows)
        {
            var i = rows.FindIndex(r => r.Id == id);
            if (i < 0) return Task.FromResult<StoredSession?>(null);
            rows[i] = rows[i] with { Name = name, Data = data with { SessionName = name }, UpdatedAt = Now() };
            return Task.FromResult<StoredSession?>(rows[i]);
        }
    }

    public Task<bool> DeleteAsync(Guid id)
    {
        lock (rows) return Task.FromResult(rows.RemoveAll(r => r.Id == id) > 0);
    }

    public Task ImportAsync(bool replaceAll, IReadOnlyList<LoadSession> sessions)
    {
        lock (rows)
        {
            if (replaceAll) rows.Clear();
            foreach (var s in sessions)
            {
                if (rows.Any(r => r.Data.SessionId == s.SessionId)) continue;
                var name = string.IsNullOrWhiteSpace(s.SessionName) ? "Unnamed session" : s.SessionName.Trim();
                var t = Iso(DateTimeOffset.Parse(s.SavedAt));
                rows.Add(new StoredSession(Guid.NewGuid(), name, s with { SessionName = name }, t, t));
            }
            return Task.CompletedTask;
        }
    }
}
```

</details>
