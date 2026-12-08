# SPI — Seismic Processing Interface

SPI is a locally hosted web application for building and running seismic-processing workflows on an HPC cluster. It runs as a Docker Compose application: the web interface and API run on your computer, while the HPC connection and processing workers run on your selected cluster.

This guide explains how to install SPI from this GitHub repository on a personal workstation. The commands below use **Windows 10/11 with PowerShell** as the main example. macOS and Linux notes are included where the setup differs.

> **Important — local installation:** SPI is currently designed for a single local operator. Keep it on your own computer and use the default localhost-only web address. Do not expose the application or its backend directly to the public internet or deploy this configuration as a multi-user hosted service.

## 1. What you need before installing

Install the following software:

1. **Git** — to clone the repository.
2. **Docker Desktop** — with the Docker Compose v2 plugin enabled. On Windows, use the WSL 2 backend and make sure Docker Desktop is running before continuing.
3. **An SSH account on your HPC cluster** — the account must be allowed to log in to the cluster and submit the SLURM jobs you intend to run.

You will also need:

- The hostname and SSH port of the HPC login node (usually port `22`).
- Your HPC username.
- A writable directory in your HPC home or project space for SPI (for example, `/home/<hpc-username>/programs/spi`). Use a dedicated directory; do not select a directory containing unrelated files.
- An SSH key pair accepted by the HPC cluster. The private key stays on your computer; the public key must be authorized for your HPC account.
- The SLURM partition name and the job limits applicable to your account.

## 2. Download the SPI repository

Open PowerShell and choose the directory where you want to keep the project. Replace `<OWNER>` and `<REPOSITORY>` with the GitHub account or organization and repository name.

```powershell
cd D:\Projects
git clone https://github.com/<OWNER>/<REPOSITORY>.git
cd <REPOSITORY>
```

The repository should contain `compose.yaml` (or `docker-compose.yml`), `backend`, and `frontend` directories. Run all subsequent Docker Compose commands from this repository's root directory — the directory containing the Compose file.

## 3. Prepare your SSH directory

SPI mounts your computer's SSH directory into the backend container as read-only. This allows SPI to use your SSH key and `known_hosts` file without copying private keys into the repository or Docker image.

### Windows

The usual SSH directory is:

```text
C:\Users\<your-Windows-username>\.ssh
```

Check whether it exists:

```powershell
Test-Path "$env:USERPROFILE\.ssh"
```

If you do not already have an SSH key pair for the HPC cluster, create one. This example uses a separate key file so it does not overwrite an existing default key:

```powershell
ssh-keygen -t ed25519 -f "$env:USERPROFILE\.ssh\id_ed25519_spi" -C "spi-hpc"
```

Choose a passphrase when prompted. Keep the private key (`id_ed25519_spi`) private. Give the public key (`id_ed25519_spi.pub`) to your HPC administrator or add it to your HPC account's `~/.ssh/authorized_keys` using the cluster's approved procedure.

If your HPC administrator requires a different key type, follow their instructions and use the corresponding filenames in the SPI connection settings.

### macOS and Linux

The standard SSH directory is usually `~/.ssh`. You can create a dedicated key in the same way:

```bash
ssh-keygen -t ed25519 -f "$HOME/.ssh/id_ed25519_spi" -C "spi-hpc"
```

Authorize the `.pub` key on the HPC account. Do not copy the private key to the cluster.

## 4. Verify the HPC host key and create `known_hosts`

Before connecting through SPI, connect to the cluster once from your computer's terminal. Verify the server's host-key fingerprint with your HPC administrator or the cluster's official documentation before accepting it.

Windows PowerShell example:

```powershell
ssh -i "$env:USERPROFILE\.ssh\id_ed25519_spi" <hpc-username>@<hpc-hostname>
```

macOS/Linux example:

```bash
ssh -i "$HOME/.ssh/id_ed25519_spi" <hpc-username>@<hpc-hostname>
```

When the SSH client asks whether to trust the host, accept only after you have verified the fingerprint. This stores the host key in your `known_hosts` file. Log out after confirming that SSH access works.

If your organization supplies a managed `known_hosts` file, use that file instead. Do not disable host-key checking to work around a connection problem.

## 5. Create the local `.env` file

The Compose configuration needs a `.env` file in the repository root. It contains local installation settings and must not be committed to GitHub.

In PowerShell, open a new file:

```powershell
notepad .env
```

Add the following settings. Replace the Windows username with the account name of the person running Docker Desktop:

```dotenv
SPI_SSH_HOST_DIR=C:/Users/<your-Windows-username>/.ssh
SPI_WEB_PORT=8080
SPI_HPC_ACCESS_LEASE_MINUTES=120
```

Save the file as `.env` in the repository root. Make sure Notepad did not save it as `.env.txt`.

For macOS, set `SPI_SSH_HOST_DIR` to your SSH directory, usually `/Users/<your-macOS-username>/.ssh`. For Linux, it is usually `/home/<your-linux-username>/.ssh`. Keep the other two settings as shown unless you need a different local web port or access-lease duration.

**Do not put your SSH private-key contents, SSH passphrase, HPC password, or other credentials in `.env`.** The HPC host, username, remote directory, and key filenames are configured in the SPI interface after startup.

If you use a non-default SSH directory, set `SPI_SSH_HOST_DIR` to that directory's absolute path. The directory must be accessible to Docker Desktop.

## 6. Build and start SPI

Make sure Docker Desktop is running. From the repository root, run:

```powershell
docker compose up -d --build
```

The first build downloads base images and installs the application dependencies, so it can take longer than later starts. Check that both services are running:

```powershell
docker compose ps
```

To view startup logs if a service does not start:

```powershell
docker compose logs --tail 150 backend
docker compose logs --tail 150 frontend
```

## 7. Create the first SPI administrator

After the backend container is running, create the initial SPI administrator account:

```powershell
docker compose exec backend python -m app.cli create-admin
```

Follow the prompts in the terminal. Use the credentials you create here to sign in to SPI. This is the SPI application account; it is separate from your HPC SSH account.

## 8. Open SPI in your browser

Open:

**http://localhost:8080**

Sign in using the SPI administrator credentials created in the previous step.

If you changed `SPI_WEB_PORT` in `.env`, use that port instead. For example, if it is `8090`, open `http://localhost:8090`.

The application is bound to localhost by default. Keep that restriction in place for this single-operator installation.

## 9. Add your HPC connection in SPI

Open the **HPC Connections** area in SPI and create a connection profile using the details supplied by your HPC administrator.

Typical connection values are:

| Setting | What to enter |
|---|---|
| Host | HPC login-node hostname or address |
| Port | SSH port, usually `22` |
| Username | Your HPC account username |
| Remote root | A dedicated absolute path writable by your HPC account, e.g. `/home/<hpc-username>/programs/spi` |
| Private key path | Path relative to the mounted SSH directory, e.g. `id_ed25519_spi` |
| Public key path | Path relative to the mounted SSH directory, e.g. `id_ed25519_spi.pub`, if requested |
| Known hosts path | Usually `known_hosts` |

The key paths are **inside the mounted SSH directory**, not Windows paths. For example, enter `id_ed25519_spi`, not `C:\Users\...\id_ed25519_spi`.

Use a remote root directory dedicated to SPI. The installer creates and manages its own folders there, including:

```text
<remote-root>/
  .venv/
  workers/
  storage/data/
  projects/
  tmp/
```

Do not point the remote root at your home directory itself, a shared software directory, or a directory containing unrelated data. The installer protects unmanaged worker and virtual-environment directories and may refuse to replace them.

Test the SSH connection from the SPI interface. If your private key is encrypted, SPI may ask you to enter its passphrase when establishing access. Do not save the passphrase in `.env` or in the repository.

## 10. Initialize the HPC worker environment

After the SSH connection succeeds, use **Initialize HPC** in the HPC access panel.

SPI deploys the worker source bundled in this repository to the selected remote root, creates a Python virtual environment, installs the worker dependencies listed in the bundled `backend/hpc/requirements.txt`, and verifies that the worker runner is available.

The remote cluster must provide:

- Python 3.10 or newer.
- Python virtual-environment support (`venv`).
- `tar` on the login node.
- Permission to create files in the selected remote root.
- Access to the Python package index or an approved package mirror so the worker dependencies can be installed.

The worker dependencies include NumPy and `segyio`. Some HPC clusters restrict outbound network access from login nodes. If installation cannot download packages, ask the cluster administrator which package mirror or approved installation method to use; do not bypass cluster policy.

Initialization is an explicit action. It is not performed every time you connect. Do not initialize into a directory containing unmanaged worker files or an unrelated `.venv`. If SPI reports a backup location, leave that backup in place until you have verified the new environment and confirmed the old files are no longer needed.

When initialization and verification complete successfully, the HPC worker status should show as ready.

## 11. Create a SLURM cluster configuration

Before submitting a processing workflow, open **Cluster Configurations** and create a configuration for the target cluster. Enter values provided by your HPC administrator, including:

- Configuration name.
- SLURM job name.
- Partition or queue.
- Number of nodes.
- Number of tasks.
- CPUs per task.
- Wall-time limit.
- Memory request.

Use values permitted by your account and the selected partition. A cluster connection profile and a SLURM cluster configuration are separate settings: the connection profile provides SSH access, while the cluster configuration supplies the job parameters used for submissions.

You can then create a project, add processing modules to its workflow, configure the required data and parameters, and submit the workflow to the HPC cluster.

## 12. Stop, restart, update, and back up SPI

Run these commands from the repository root.

Stop the containers without deleting your local database:

```powershell
docker compose down
```

Start the existing installation again:

```powershell
docker compose up -d
```

After pulling a newer version of the repository, rebuild and restart the services:

```powershell
git pull
docker compose up -d --build
```

Back up the `database` directory regularly. It contains the local SPI database, including application accounts and saved configuration/project information. Keep backups somewhere outside the Git repository. HPC-side data and project files are stored separately on the remote cluster.

To inspect live logs:

```powershell
docker compose logs -f backend
```

Press `Ctrl+C` to stop following logs; this does not stop the containers.

## 13. Troubleshooting

### Docker says `.env` is missing

Make sure you created `.env` in the same directory as the Compose file. Check that Windows did not append `.txt` to the filename.

### Docker cannot mount the SSH directory

Check that `SPI_SSH_HOST_DIR` in `.env` points to an existing directory. On Windows, use forward slashes, for example `C:/Users/alex/.ssh`. Make sure Docker Desktop can access the drive containing that directory.

### The browser cannot connect to SPI

Check service status and logs:

```powershell
docker compose ps
docker compose logs --tail 150 frontend
docker compose logs --tail 150 backend
```

Confirm that the browser URL uses the port configured by `SPI_WEB_PORT`.

### SSH connection fails

Verify that you can connect from a terminal using the same HPC hostname, username, port, and key. Confirm that the public key is authorized on the HPC account, the private-key filename is correct, and the host key is present in `known_hosts`. Check that the key paths entered in SPI are relative to the mounted SSH directory.

### HPC initialization fails

Check the remote root path, write permissions, Python version, `venv` support, and availability of `tar`. Check whether the HPC login node can reach the configured Python package index or package mirror. Read the full error displayed by SPI and the backend log:

```powershell
docker compose logs --tail 200 backend
```

Do not delete an SPI backup directory or overwrite an existing unmanaged `workers` or `.venv` directory just to retry initialization. Resolve the reported conflict first.

### A workflow cannot be submitted

Confirm that HPC access is active, the worker environment is verified as ready, and a valid SLURM cluster configuration is selected for the project. Check that the partition and requested resources are allowed for your account.

## 14. Security and data notes

- Keep `.env`, the local `database` directory, SSH private keys, passphrases, and credentials out of Git commits and public issue reports.
- Do not upload private keys or credentials to GitHub.
- Keep the web interface bound to localhost. Do not change the Compose port binding to `0.0.0.0` for a public deployment.
- Use a dedicated remote SPI directory and follow your HPC site's SSH, compute, storage, and package-installation policies.
- Back up the local `database` directory and important HPC data independently.

---

## Maintainer checklist before publishing this repository

Before making the repository public, confirm that it does **not** contain:

- A real `.env` file or any environment-specific secrets.
- `database/spi.db`, database backups, or other runtime database files.
- SSH private keys, public keys belonging to a real user, `known_hosts` files, or credentials.
- Logs, temporary files, or real HPC project data.

Provide a safe `.env.example` containing only non-secret example values, and make sure `.env`, runtime database files, and local secrets are ignored by Git. Replace the `<OWNER>` and `<REPOSITORY>` placeholders in this README once the GitHub repository URL is known.
