#!/usr/bin/env bash
# First-time, private-first deployment. Never imports demo data.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
project=${GCP_PROJECT_ID:?Set GCP_PROJECT_ID to the target project ID}
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
gc(){ gcloud "$@" --project="$project" --quiet; }
active=$(gcloud auth list --filter=status:ACTIVE --format='value(account)')
[[ -n "$active" ]] || { echo "An active gcloud account is required." >&2; exit 1; }
[[ "$(gc projects describe "$project" --format='value(projectId)')" == "$project" ]] || exit 1
[[ "$(gc billing projects describe "$project" --format='value(billingEnabled)')" =~ ^[Tt]rue$ ]] || { echo "Billing unavailable"; exit 1; }
echo "Verified account and billing for $project."
if [[ ${1:-} == check ]]; then
 gc services list --enabled --format='value(config.name)'
 exit
fi
: "${REGION:?Set REGION}" "${MAIL_FROM:?Set MAIL_FROM}" "${RESEND_SECRET:?Set RESEND_SECRET to the existing secret name}"
[[ $REGION =~ ^[a-z]+-[a-z]+[0-9]+$ && $RESEND_SECRET =~ ^[a-zA-Z0-9_-]+$ && $MAIL_FROM =~ ^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+$ ]] || exit 1
[[ ${1:-} == deploy ]] || { echo 'Use check or deploy'; exit 1; }
gc secrets versions describe latest --secret="$RESEND_SECRET" --format='value(state)' | grep -q '^ENABLED$'
docker info >/dev/null
docker build -t relay:gcp .
echo "This creates billable Cloud Run, Cloud SQL, Memorystore, Artifact Registry, Cloud Storage, networking and secret resources in $project / $REGION."
read -r -p "Type the project ID to provision new resources: " reply
[[ "$reply" == "$project" ]] || exit 1
gc services enable run.googleapis.com sqladmin.googleapis.com redis.googleapis.com compute.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com iam.googleapis.com storage.googleapis.com
suffix=$(openssl rand -hex 4)
base="relay-$suffix"
network="$base-net"
bucket="$project-$suffix"
image="$REGION-docker.pkg.dev/$project/$base/server:v2"
account="$base@$project.iam.gserviceaccount.com"
job="$base-init@$project.iam.gserviceaccount.com"
conn="$project:$REGION:$base"
echo "Resource prefix $base. Keep this value for recovery. Do not rerun deployment after partial provisioning."
printf '%s\n' "$base" > "gcp/$base.prefix"
tmp=$(mktemp -d)
trap 'rm -f -- "$tmp/root.json" "$tmp/config.json" "$tmp/env.yaml" "$tmp/headers"; rmdir "$tmp" 2>/dev/null || true' EXIT
export DOCKER_CONFIG="$tmp"
gc artifacts repositories create "$base" --repository-format=docker --location="$REGION"
gcloud auth print-access-token | docker login -u oauth2accesstoken --password-stdin "https://$REGION-docker.pkg.dev"
docker tag relay:gcp "$image"
docker push "$image"
gc iam service-accounts create "$base" --display-name="Relay runtime"
gc iam service-accounts create "$base-init" --display-name="Relay schema bootstrap"
gc compute networks create "$network" --subnet-mode=custom
gc compute networks subnets create "$base-subnet" --network="$network" --range=10.172.0.0/24 --region="$REGION"
gc storage buckets create "gs://$bucket" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
gc storage buckets update "gs://$bucket" --versioning
gc storage buckets add-iam-policy-binding "gs://$bucket" --member="serviceAccount:$account" --role=roles/storage.objectUser
for principal in "$account" "$job"; do
 gc projects add-iam-policy-binding "$project" --member="serviceAccount:$principal" --role=roles/cloudsql.client --condition=None >/dev/null
done
create_secret(){ gc secrets create "$1" --replication-policy=automatic --data-file=-; }
allow_secret(){ gc secrets add-iam-policy-binding "$1" --member="serviceAccount:$2" --role=roles/secretmanager.secretAccessor >/dev/null; }
allow_secret "$RESEND_SECRET" "$account"
root=$(openssl rand -hex 32)
runtime=$(openssl rand -hex 32)
printf '{"--root-password":"%s"}' "$root" > "$tmp/root.json"
gc sql instances create "$base" --database-version=POSTGRES_17 --edition=enterprise --tier=db-custom-1-3840 --region="$REGION" --storage-size=10GB --backup-start-time=03:00 --enable-point-in-time-recovery --flags-file="$tmp/root.json"
gc sql databases create relay --instance="$base"
socket="%2Fcloudsql%2F$project%3A$REGION%3A$base"
printf 'postgresql://postgres:%s@localhost/relay?host=%s' "$root" "$socket" | create_secret "$base-admin"
printf 'postgresql://relay_app:%s@localhost/relay?host=%s' "$runtime" "$socket" | create_secret "$base-db"
unset root runtime
allow_secret "$base-admin" "$job"
allow_secret "$base-db" "$job"
allow_secret "$base-db" "$account"
gc run jobs deploy "$base-init" --image="$image" --region="$REGION" --service-account="$job" --set-cloudsql-instances="$conn" --set-secrets="ADMIN_URL=$base-admin:1,DATABASE_URL=$base-db:1" --command=node --args=cloud/bootstrap.mjs --max-retries=1 --wait
for secret in "$base-admin" "$base-db"; do
 gc secrets remove-iam-policy-binding "$secret" --member="serviceAccount:$job" --role=roles/secretmanager.secretAccessor >/dev/null
done
gc redis instances create "$base" --size=1 --tier=basic --region="$REGION" --network="projects/$project/global/networks/$network" --connect-mode=direct-peering --redis-version=redis_7_2 --enable-auth --redis-config=maxmemory-policy=noeviction
host=$(gc redis instances describe "$base" --region="$REGION" --format='value(host)')
auth=$(gc redis instances get-auth-string "$base" --region="$REGION" --format='value(authString)' | python3 -c 'import sys,urllib.parse; a=sys.stdin.read().strip(); assert a; print(urllib.parse.quote(a,safe=""))')
[[ -n "$host" && -n "$auth" ]]
printf 'redis://:%s@%s:6379' "$auth" "$host" | create_secret "$base-cache"
unset auth
allow_secret "$base-cache" "$account"
printf 'APP_ORIGIN: "https://relay.invalid"\nMAIL_FROM: "%s"\nGCS_BUCKET: "%s"\nOAUTH_CLIENTS: "{}"\n' "$MAIL_FROM" "$bucket" > "$tmp/env.yaml"
gc run deploy "$base" --image="$image" --region="$REGION" --service-account="$account" --network="$network" --subnet="$base-subnet" --vpc-egress=private-ranges-only --set-cloudsql-instances="$conn" --env-vars-file="$tmp/env.yaml" --set-secrets="RESEND_API_KEY=$RESEND_SECRET:latest,DATABASE_URL=$base-db:1,REDIS_URL=$base-cache:1" --execution-environment=gen2 --min=1 --max=3 --no-cpu-throttling --cpu=1 --memory=1Gi --port=3000 --timeout=3600 --concurrency=40 --no-allow-unauthenticated
url=$(gc run services describe "$base" --region="$REGION" --format='value(status.url)')
[[ $url == https://*.run.app ]]
gc run services update "$base" --region="$REGION" --update-env-vars="APP_ORIGIN=$url"
printf 'Authorization: Bearer %s\n' "$(gcloud auth print-identity-token)" > "$tmp/headers"
curl -fsS -H "@$tmp/headers" "$url/healthz" | python3 -c 'import json,sys; assert json.load(sys.stdin)["ok"]==True'
echo "Healthy private service $url"
read -r -p "Type PUBLISH to allow public access to the Relay login and API endpoints, or press Enter to keep private: " publish
if [[ "$publish" == PUBLISH ]]; then
 gc run services add-iam-policy-binding "$base" --region="$REGION" --member=allUsers --role=roles/run.invoker >/dev/null
 curl -fsS --retry 5 --retry-all-errors "$url/healthz"
 [[ "$(curl -sS -o /dev/null -w '%{http_code}' "$url/api/state")" == 401 ]]
 echo "Relay login live at $url"
fi
