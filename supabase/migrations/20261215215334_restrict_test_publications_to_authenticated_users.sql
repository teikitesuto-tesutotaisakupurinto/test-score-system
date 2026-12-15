drop policy if exists publications_student_read on public.test_publications;
create policy publications_student_read
on public.test_publications
for select
to authenticated
using (active = true);
