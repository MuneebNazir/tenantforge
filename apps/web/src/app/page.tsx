import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center p-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>TenantForge</h1>
          </CardTitle>
          <CardDescription>A multi-tenant B2B SaaS core.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button disabled>Sign in (coming soon)</Button>
        </CardContent>
      </Card>
    </main>
  );
}
