"""Rebuild the technical report from repository evidence. Requires reportlab and pypdf."""
from pathlib import Path
from xml.sax.saxutils import escape
import json
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle, Image, Preformatted
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from pypdf import PdfReader

ROOT=Path(__file__).resolve().parent.parent
OUT=ROOT/'output/pdf'; OUT.mkdir(parents=True,exist_ok=True)
evidence=json.loads((ROOT/'docs/evidence/course-tests.json').read_text(encoding='utf-8-sig'))
traces=json.loads((ROOT/'docs/evidence/api-responses.json').read_text(encoding='utf-8-sig'))
ops=json.loads((ROOT/'docs/course-api.json').read_text(encoding='utf-8-sig'))
meta_path=ROOT/'submission/report-details.json'
meta=json.loads(meta_path.read_text()) if meta_path.exists() else {}
GREEN=colors.HexColor('#154C3D'); PALE=colors.HexColor('#E8F1EC'); INK=colors.HexColor('#253D34')
styles=getSampleStyleSheet()
styles.add(ParagraphStyle(name='Body',fontName='Helvetica',fontSize=10.5,leading=15,textColor=INK,spaceAfter=10))
styles.add(ParagraphStyle(name='TitleGreen',fontName='Helvetica-Bold',fontSize=28,leading=34,textColor=GREEN,spaceAfter=20))
styles.add(ParagraphStyle(name='SectionGreen',fontName='Helvetica-Bold',fontSize=19,leading=24,textColor=GREEN,spaceAfter=16))
styles.add(ParagraphStyle(name='SmallGreen',fontName='Helvetica',fontSize=8,leading=11,textColor=INK,spaceAfter=5))
styles.add(ParagraphStyle(name='CodeGreen',fontName='Courier',fontSize=8,leading=11,textColor=INK,backColor=PALE,borderPadding=8,spaceAfter=12))
story=[];toc=[];page=1
def p(text,style='Body'):story.append(Paragraph(text,styles[style]))
def space(n=12):story.append(Spacer(1,n))
def section(title):
 global page
 story.append(PageBreak());page+=1;toc.append((title,page));p(title,'SectionGreen')
def table(rows,widths,small=True):
 cells=[[Paragraph(escape(str(v)),styles['SmallGreen' if small else 'Body']) for v in row] for row in rows]
 t=Table(cells,colWidths=widths,repeatRows=1,hAlign='LEFT');t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),PALE),('VALIGN',(0,0),(-1,-1),'TOP'),('BOTTOMPADDING',(0,0),(-1,-1),7),('TOPPADDING',(0,0),(-1,-1),7),('LINEBELOW',(0,0),(-1,-1),.4,colors.HexColor('#CCDCD2'))]));story.append(t);space()
def code(text):story.append(Preformatted(text,styles['CodeGreen'],maxLineLength=83))
def fig(path,width,maxheight):
 im=Image(str(ROOT/path));scale=min(width/im.imageWidth,maxheight/im.imageHeight);im.drawWidth=im.imageWidth*scale;im.drawHeight=im.imageHeight*scale;story.append(im);space(8)

space(45);p('Barangay E-Service<br/>and Request Management System','TitleGreen')
p('Systems Integration Backend Prototype','SectionGreen');space(20)
p('<b>Course:</b> ITEC 116 - IT Elective 4<br/>Systems Integration and Architecture 2')
p('<b>Instructor:</b> John Vincent A. Dallego, MIT')
p('<b>Student:</b> '+escape(meta.get('studentName') or 'Full name awaiting confirmation'))
p('<b>Section:</b> '+escape(meta.get('section') or 'Awaiting confirmation'))
p('<b>Prepared:</b> 26 November 2026')
space(18)
p('<b>Repository:</b><br/><link href="https://github.com/Nyytsuu/Barangay-e-service" color="#154C3D">https://github.com/Nyytsuu/Barangay-e-service</link>')
p('<b>Narrated video:</b> '+escape(meta.get('videoUrl') or 'Pending student recording and verified shareable link'))
space(15)
p('<b>Submission draft.</b> Technical implementation and automated evidence are included. Confirm student details, add the working video link, capture the live Postman screenshots, and grant instructor access before final submission.')

section('Contents')
toc_index=len(story);story.append(Spacer(1,1))
p('Source documents: final project brief and Labs 03-06 supplied by the student. This report describes the NestJS/MySQL implementation in course/. The earlier SQLite prototype is retained separately.','SmallGreen')

section('1. Project overview and system analysis')
p('The system manages barangay document requests through resident accounts, staff processing and administrative oversight. It supports Barangay Clearance, Certificate of Residency and Certificate of Indigency. Residents can submit and track requests without relying only on in-person status inquiries.')
p('<b>Objectives.</b> Store requests reliably in a relational database, protect resident records, make status changes traceable, and expose an API that follows the supplied lab design.')
table([['User','Responsibilities'],['Resident','Register, sign in, maintain own profile, submit requests, attach files, read own notifications.'],['Staff','Read resident records, process requests, approve/reject, mark documents ready and claimed, review reports.'],['Administrator','Manage staff and document types, maintain residents, process requests, inspect audit events.']],[100,390],False)
p('<b>Scope.</b> Authentication, resident/staff CRUD, document-type CRUD, request lifecycle, private attachments, notifications and summary reporting. A small vanilla JavaScript portal consumes the same API. React and Docker are optional in the brief and are not claimed here.')
p('<b>Boundaries.</b> This is a backend prototype. It does not issue a legally certified physical document, process payments or prove real-world identity. Live email requires configuration and a verified sender. Existing SQLite records remain available in the legacy version; they have not been automatically imported into MySQL.')

section('2. System architecture')
p('The client sends HTTPS JSON requests to NestJS. Global middleware applies security headers and rate limits. The authentication guard validates the bearer token and live session, then checks roles. Controllers delegate to services, which validate fields and enforce ownership and workflow rules. The repository wraps TypeORM access to MySQL.')
code('Postman / Browser\n        | HTTPS + Bearer JWT\nNestJS middleware and authentication guard\n        |\nResource controller\n        |\nBusiness service ---- private file storage\n        |\nBarangayRepository / TypeORM\n        |\nMySQL 8.4 ---- notification queue\n                     |\n                Email worker ---- Resend (optional)')
p('Successful responses travel back through the service and controller as JSON, except authorized file downloads and 204 responses. The global exception filter returns a consistent Lab 05 error envelope and records failed authentication/authorization events.')
p('<b>Deployment used for verification.</b> Node.js 24 runs on the local Windows computer. MySQL binds to 127.0.0.1:3307; the course application uses HTTPS on 127.0.0.1:3443. File bytes live outside the web root under private-files/. No public hosting or publicly trusted certificate is claimed.')
p('<b>Integration behavior.</b> Request changes, notifications and request audit entries commit together. The email worker uses a durable unique delivery claim to prevent automatic duplicate sending after an uncertain provider response.')

section('3. Database design')
fig(Path('docs/images/erd.png'),490,310)
p('Figure 1. Supplied corrected ERD. The six core entities and their relationships are implemented in MySQL through TypeORM.','SmallGreen')
table([['Entity','Key and important constraints'],['Resident','ResidentID INT PK; unique Email; FullName 120; Address 255; PasswordHash 255.'],['Staff','StaffID INT PK; unique Email; Staff/Admin role; bcrypt hash.'],['DocumentType','DocumentTypeID INT PK; unique DocumentName 100; nullable Description 255.'],['DocumentRequest','RequestID INT PK; resident and type FKs; nullable processor FK; RequestedAt DATETIME; constrained status.'],['RequestAttachment','AttachmentID INT PK; request FK; FileName 255; private FilePath key 500; UploadedAt DATETIME.'],['Notification','NotificationID INT PK; non-null request FK; Message 500; nullable SentAt; Pending/Sent/Failed.']],[100,390])
p('IDs auto-increment. Restrictive foreign keys preserve references. Physical table names use lowercase for cross-platform consistency. MySQL enums enforce the specified role/status sets instead of VARCHAR CHECK declarations. Supporting entities are Session, AuditEvent, StoredUpload and EmailDelivery. Soft deletion adds isActive to account/catalogue tables.','SmallGreen')

section('4. REST API design: accounts and catalogue')
p('Base URL: <b>https://localhost:3443/api/v1</b>. Resources use camelCase JSON fields and numeric IDs. Successful lists are bare arrays, and successful record operations return a single object. Pagination uses page and limit (maximum 100).')
selected=[o for o in ops if any(o['path'].startswith('/api/v1/'+x) for x in ['auth','residents','staff','document-types'])]
table([['Method','Path below /api/v1','Access']]+[[o['method'],o['path'][7:],o['access']]for o in selected],[48,235,207])
p('Enrollment requires a password over HTTPS; passwordHash is never accepted or returned. DELETE deactivates an account or document type, preserving request references. Email/role/password changes revoke relevant sessions. The final administrator cannot be deactivated or demoted.','SmallGreen')

section('5. REST API design: requests and integrations')
selected=[o for o in ops if o not in [x for x in ops if any(x['path'].startswith('/api/v1/'+s)for s in ['auth','residents','staff','document-types'])]]
table([['Method','Path below /api/v1','Access']]+[[o['method'],o['path'][7:],o['access']]for o in selected],[48,235,207])
p('The 15 required Lab 05 operations are included within 31 total operations. The upload extension accepts PDF/PNG/JPEG bytes, verifies type/signature and a 5 MiB limit, and returns a UUID key. The required attachment metadata endpoint accepts only a key bound to the same request and uploader.')
p('Request creation starts at Pending. Staff can move Pending to Approved or Rejected, Approved to Ready or Rejected, and Ready to Claimed. Closed requests cannot be reopened. PUT validates the complete required field set; PATCH accepts a status. Request processing uses a row lock and transaction.')
code('{"success": false, "statusCode": 401,\n "message": "Request could not be completed.",\n "errors": ["A bearer token is required."],\n "timestamp": "<server timestamp>"}')
p('Status codes include 200/201/204 for success, 400 for validation, 401 for authentication, 403 for authorization, 404 for missing records, 409 for conflicts and 429 for rate limiting.','SmallGreen')

section('6. Authentication and security')
p('Passwords use bcrypt with cost 12 and a unique salt. Login compares the stored hash, then issues an HS256 JWT valid for one hour. Verification restricts the algorithm, issuer and audience and checks expiry, signature and an active database session. The current database account determines the role, so a stale role claim cannot grant extra access.')
fig(Path('docs/images/authentication.png'),470,380)
p('Figure 2. Supplied authentication flow. Missing/invalid/expired tokens return 401; authenticated users without role/ownership permission receive 403.','SmallGreen')
p('Logout deletes the session. Password changes revoke all sessions for that account. Zod rejects unexpected privilege/owner fields and invalid lengths. TypeORM uses parameterized queries. File storage is private and download endpoints repeat ownership checks. Security middleware applies no-store caching and rate limits. Failed access and processing/account events enter an audit trail.','SmallGreen')

section('7. Backend implementation')
table([['File','Role'],['course/app.module.ts and domain.modules.ts','Compose auth, resident, staff, document-type and request modules with shared services.'],['course/documenttypes.controller.ts','Receives POST/PATCH/GET/DELETE requests and delegates to the service.'],['course/service.ts','Validates DTOs, checks business rules, handles workflow and database transactions.'],['course/repository.ts','Provides the TypeORM repository abstraction and audit writing.'],['course/entities.ts and database.ts','Map tables, columns and relations and configure MySQL.'],['course/auth.ts and errors.ts','Implement login/session verification and standardized exception responses.'],['course/email.ts','Polls pending notifications and records provider outcomes.'],['course/public/','Serves a small portal using the same protected API.']],[205,285])
p('<b>Example: creating a document type.</b> Postman sends a POST body with documentName and description. The guard requires Admin. The controller calls saveType. The service validates lengths and fields, calls the repository to save a DocumentType, records an audit event and returns the saved record. MySQL enforces a unique name. A duplicate becomes HTTP 409.')
p('<b>Startup.</b> npm run setup:course initializes an empty schema or verifies an existing schema without silently changing it. npm run start:dev compiles and launches the HTTPS NestJS server. npm run build:course refreshes compiled output during development. Secrets are read from a local ignored environment file.')
p('<b>Version control.</b> Meaningful commits capture the preserved baseline, MySQL data layer, authentication, domain workflows, tests/portal and documentation. The repository is private under the student account. Instructor access still requires the correct GitHub username.')

section('8. API testing and validation')
p(f'The saved Postman collection executed through Newman over HTTPS against a disposable MySQL database: <b>{evidence["requests"]} requests, {evidence["assertions"]} assertions, {len(evidence["failures"])} failures</b>. A source inventory confirms coverage of every one of the 31 API operations.')
p('Evidence timestamp (UTC): '+escape(evidence['executedAt'])+'. The preserved legacy regression suite also passed all 52 tests. Both TypeScript builds passed.')
for item in evidence['checks']:p('&#8226; '+escape(item))
p('<b>Isolation.</b> Tests assert the database name barangay_course_test before rebuilding it. The submitted SQL file restores that test schema and its metadata is compared with TypeORM before the collection runs. Credentials, bearer tokens and actual private records are excluded from committed evidence.')
p('<b>Validation limits.</b> Newman is the Postman command-line runner. These results are not a claim that the Postman desktop UI, live inbox delivery or production deployment has been demonstrated. Add representative live Postman screenshots before final submission. The application uses a local self-signed certificate; verification explicitly trusts that certificate instead of disabling TLS checks.')

section('9. Actual response excerpts')
p('The excerpts below come from the saved Newman execution against MySQL. JWT values are redacted. These are text evidence, not fabricated Postman screenshots. Full traces are in docs/evidence/api-responses.json.','SmallGreen')
for name in ['Create document type','Update document type','Protected route requires JWT']:
 trace=next(x for x in traces if x['name']==name)
 p(escape(f'{trace["method"]} {trace["path"]} - HTTP {trace["status"]}'), 'Body');code(trace['response'])
p('For the final screenshots, open these requests in Postman and capture both the request configuration and actual response pane. Include successful CRUD, login and the rejected protected request. Hide password values and redact tokens.','SmallGreen')

section('10. Conclusion and remaining submission work')
p('The implemented backend uses the required NestJS, TypeORM, MySQL and JWT stack and supports the barangay workflow described by the supplied labs. Automated checks confirm the API contracts, database restoration/persistence and key access controls. The optional portal uses real API records rather than hardcoded account or request lists.')
p('The project cannot yet be described as a complete submitted assessment. The student must confirm their cover details, provide live Postman screenshots, record the required 5-10 minute walkthrough with their own narration, verify its shareable link, grant the instructor repository access, and complete the live presentation and Classroom submission.')
p('Email delivery code is present and mock-tested, but a verified sender, credentials and a real send test remain. Public hosting and trusted production certificates are not provisioned. Production dependency auditing recorded no known findings; the Newman development dependency chain still contains an upstream Faker advisory. Use trusted local collections and track upstream fixes.')
p('<b>Future improvements.</b> Verified contact enrollment, production backup/restore procedures, attachment malware scanning and operational delivery reconciliation would strengthen a public deployment. The design also permits a richer frontend without changing the protected REST contracts.')
p('<b>Understanding the implementation.</b> Rehearse the controller-to-database walkthrough in docs/demo-guide.md. Explain why authorization runs on the server, why deactivation preserves relationships, why transactions combine request and notification changes, and why an email provider acceptance is not evidence of inbox delivery.')

section('11. References and appendix')
for ref in ['ITEC 116 Final Project - Systems Integration Backend Prototype, supplied student copy, sections 2-7.','Laboratory Activity 03: Government Barangay E-Service, supplied system proposal.','Laboratory 04: Barangay E-Service Database Design and corrected ERD, supplied source.','Laboratory 05: Barangay REST API Design, corrected version, supplied source.','Laboratory 06: Authentication and Security, no-supplement version, and supplied authentication diagram.']:
 p(escape(ref))
for label,url in [('NestJS database integration','https://docs.nestjs.com/techniques/database'),('TypeORM documentation','https://typeorm.io/'),('MySQL documentation','https://dev.mysql.com/doc/'),('Postman collection runner','https://learning.postman.com/docs/collections/using-newman-cli/command-line-integration-with-newman/')]:
 p(f'{escape(label)}: <link href="{url}" color="#154C3D">{url}</link>')
p('<b>Submission files.</b> This report; private GitHub source/history; submission/Barangay_MySQL.sql; docs/postman/Course.postman_collection.json; the student video link. Presentation slides are saved in Spaces for export through its viewer.')
p('<b>Reproducibility.</b> README.md gives the current run commands. docs/course-setup.md explains installation and local credentials. docs/course-api.json lists the 31 operations. docs/evidence/ contains test results, redacted response traces and dependency audit records. docs/course-requirements.md records outstanding personal submission steps.')

contents=Table([[Paragraph(escape(title),styles['Body']),Paragraph(str(n),styles['Body'])]for title,n in toc if title!='Contents'],colWidths=[450,40]);contents.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'),('BOTTOMPADDING',(0,0),(-1,-1),8)]));story[toc_index]=contents
def footer(canvas,doc):
 canvas.setStrokeColor(PALE);canvas.line(50,47,545,47);canvas.setFillColor(INK);canvas.setFont('Helvetica',8);canvas.drawString(50,33,'Barangay E-Service | Technical documentation draft');canvas.drawRightString(545,33,str(doc.page))
path=OUT/'Barangay_Final_Project_Draft.pdf'
doc=SimpleDocTemplate(str(path),pagesize=A4,rightMargin=50,leftMargin=50,topMargin=45,bottomMargin=62,title='Barangay E-Service - Technical Documentation',author='Student details pending')
doc.build(story,onFirstPage=footer,onLaterPages=footer)
print(f'Created {path}; pages={len(PdfReader(path).pages)}; expected={page}')
if len(PdfReader(path).pages)!=page:raise RuntimeError('Unexpected pagination; inspect and repair before delivery.')
