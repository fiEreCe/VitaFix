export default async function teardown() {
  await fetch('http://127.0.0.1:4317/api/e2e/shutdown', { method: 'POST' }).catch(() => {})
  await new Promise(resolve => setTimeout(resolve, 1000))
}
