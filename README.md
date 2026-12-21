# Khamar | Poultry inventory

A single-farm application with Python 3.12, FastAPI, PostgreSQL, local SVG artwork and a responsive JavaScript frontend. The interface is English. Names and notes can use Bangla. All business dates use Asia/Dhaka. The live app has no seeded users or fictional stock.

## Start locally

Use a new UTF-8 PostgreSQL database. A database owner or another user with schema creation privileges is needed for initialization. From the extracted project directory, run the following in a Bash terminal.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
read -rsp 'PostgreSQL connection URL: ' DATABASE_URL
export DATABASE_URL
echo
python manage.py --farm "Sonali Poultry Farm" --name "Farm Owner" --username admin
LOCAL_HTTP=1 python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000/ and use the username and password you chose. Keep LOCAL_HTTP limited to local testing. The initialization command prompts for a 10–128 character password. Choose a unique username with 3–40 lowercase letters, digits, periods, underscores or hyphens. Repeating the command with a new username creates another administrator and retains the existing farm and ledger.

For Windows PowerShell, create the virtual environment with `py -3.12 -m venv .venv` and use the commands below.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:DATABASE_URL = [System.Net.NetworkCredential]::new('', (Read-Host 'PostgreSQL connection URL' -AsSecureString)).Password
.\.venv\Scripts\python.exe manage.py --farm "Sonali Poultry Farm" --name "Farm Owner" --username admin
$env:LOCAL_HTTP = '1'
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

## Deploy on Vercel

1. Provision an empty managed PostgreSQL database with backups. Copy the provider's **direct** TLS connection URL into the environment of a trusted local terminal. Use the initialization steps above against that database once. Skip the local server command. Keep the connection URL private.
2. In Vercel, create a project by importing the extracted source from a private Git repository. Set the root directory to the folder that contains main.py, requirements.txt, vercel.json and public/. Use FastAPI detection. No Node build or output directory is required.
3. Add the production variable `DATABASE_URL` with your provider's **pooled** PostgreSQL URL for the same database. Use TLS with certificate validation where supported. Example shape is `postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require`. Keep LOCAL_HTTP unset. For previews, use a separate database. Never commit credentials, demo HTML or database dumps.
4. Deploy. Alternatively, with the Vercel CLI already signed in, run `vercel link`, `vercel env add DATABASE_URL production` and `vercel --prod` in the extracted directory. Use the production HTTPS URL provided by Vercel. The project does not reserve a domain.
5. Sign in, check the farm name and feed alert threshold, and create an employee. Verify the employee can save an entry and cannot access Employees or Farm settings. Confirm persistence after reloading. Keep the database backed up and review access before operational use.

The FastAPI entry point is main.py. Vercel serves files from public/ at the site root. For details see [Vercel FastAPI deployment](https://vercel.com/docs/frameworks/backend/fastapi). The app opens one short-lived database connection per API request. Server-side sessions expire after 12 hours. A disabled account loses its sessions. Five consecutive failed logins for an existing username trigger a 10-minute lock.

## Daily workflow

- Admins manage employees, set the feed alert in kilograms, record past or current entries and void incorrect records. Employees can enter today's changes and review the farm's shared inventory, activity and reports. Each account has a password change and sign-out menu.
- On the first workday, record starting stock for each category as Stock in with the note “Opening stock”. This counts as an addition on that day. To show opening balances on your first reporting date, enter starting balances on the previous date. The application tracks pooled totals for each of the four categories.
- Record eggs collected as Stock in. Use Stock out for sales and transfers. Use Feed usage for food consumed and Wastage or Mortality for losses. Record every physical movement once. Counts are whole numbers. Feed accepts up to two decimal places in kilograms.
- Closing stock equals opening plus stock in, less stock out, consumption and wastage. The stock cards show closing balance and the day's net change. Transactions lock the category while checking negative balances. Within a business day, the sequence is the order of entry. A backdated change must leave all later balances nonnegative.
- To correct a mistake, open the entry in Activity log, choose Void entry, supply a reason and record the replacement. Voids stay in the log and are excluded from stock, charts and reports.
- In Reports, apply the desired date range of up to 366 days and select Export CSV. Each date has one row per category. The overview refreshes every minute while visible. The bell shows the feed threshold for the selected date.
- The separate offline HTML demo starts as admin. Click Admin demo or Employee demo in the top bar to switch roles. Demo changes live in the browser tab until reload and never reach PostgreSQL. Use fictional information only.

## Tests

Run from the project directory. Use a disposable PostgreSQL **test** database with a direct connection. Tests create and remove a temporary schema. They cover role boundaries, quantities, reports, concurrent deductions, retry protection, corrections and session invalidation.

```bash
python -m pip install pytest httpx
read -rsp 'Test database URL: ' TEST_DATABASE_URL
export TEST_DATABASE_URL
echo
python -m pytest -q
```

The distribution includes Inter and Lucide license files. The offline preview is a separate deliverable and is not part of the production deployment.
