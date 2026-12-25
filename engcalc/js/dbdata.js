/* Database examples: the COMPANY textbook database, the ERD case studies of the labs (solved), EERD, normalization
   tables, relational algebra and practice questions. ERDs are written in the text form that js/dbcore.js reads. */
(function(root){
'use strict';
const ERD = {
company: ['COMPANY (textbook)', `entity EMPLOYEE: _Ssn_, Name(Fname, Minit: char(1), Lname), Bdate, Address, Sex, Salary
entity DEPARTMENT: _Dnumber_, Dname^, {Location}, /Number_of_employees
entity PROJECT: _Pnumber_, Pname^, Plocation
weak DEPENDENT: _Dependent_name_: varchar(15), Sex, Bdate, Relationship: varchar(15)
rel WORKS_FOR: EMPLOYEE N total, DEPARTMENT 1 total
rel MANAGES: EMPLOYEE 1 as Mgr, DEPARTMENT 1 total; Mgr_start_date
rel CONTROLS: DEPARTMENT 1, PROJECT N total
rel WORKS_ON: EMPLOYEE N total, PROJECT N total; Hours: decimal(4,1)
rel SUPERVISION: EMPLOYEE 1 as Super, EMPLOYEE N as Supervisee
ident DEPENDENTS_OF: EMPLOYEE 1, DEPENDENT N total`],
bookstore: ['Online bookstore', `entity PUBLISHER: _PublisherID_, Name, Phone, Address(Street, City)
entity BOOK: _ISBN_, Title, Price, StockQty
entity GENRE: _GenreID_, Name, Description
entity MEMBER: _MemberID_, Name(First, Last), Email, {Phone}
entity ORDER: _OrderID_, OrderDate, DeliveryAddress
entity STAFF: _StaffID_, Name, HireDate, Salary
rel PUBLISHES: PUBLISHER 1, BOOK N total
rel IN_GENRE: BOOK N total, GENRE 1
rel CONTAINS: ORDER N total, BOOK N; Quantity, Price
rel PLACES: MEMBER 1, ORDER N total
rel HANDLES: STAFF 1, ORDER N total
rel SUPERVISES: STAFF 1 as Supervisor, STAFF N as Supervisee`],
hospital: ['Case 1 · Hospital', `entity PATIENT: _PatientID_, Name, Phone, Gender, BirthDate, /Age
entity DOCTOR: _DoctorID_, Name, Specialization, Salary
entity DEPARTMENT: _DeptID_, Name, Location
entity APPOINTMENT: _AppointmentID_, AppDate: date, AppTime: time, Status: varchar(12)
rel WORKS_IN: DOCTOR N total, DEPARTMENT 1
rel MAKES: PATIENT 1, APPOINTMENT N total
rel WITH_DOCTOR: DOCTOR 1, APPOINTMENT N total`],
shop: ['Case 2 · Online shopping', `entity CUSTOMER: _CustomerID_, Name(Fname, Lname), Email^, Phone, Address
entity ORDER: _OrderID_, OrderDate, TotalAmount
entity PRODUCT: _ProductID_, Name, Price, StockQty
entity PAYMENT: _PaymentID_, Method: varchar(20), PayDate, Amount
rel PLACES: CUSTOMER 1, ORDER N total
rel INCLUDES: ORDER N total, PRODUCT N; Quantity
rel PAID_BY: ORDER 1, PAYMENT 1 total`],
library: ['Case 3 · School library', `entity MEMBER: _MemberID_, Name, Grade, Phone
entity BOOK: _ISBN_, Title, PubYear
entity LIBRARIAN: _LibrarianID_, Name, Shift: varchar(10)
entity BORROWING: _BorrowID_, BorrowDate, DueDate, ReturnDate
rel BORROWS: MEMBER 1, BORROWING N total
rel OF_BOOK: BOOK 1, BORROWING N total
rel PROCESSES: LIBRARIAN 1, BORROWING N total`],
gym: ['Case 4 · Gym', `entity MEMBER: _MemberID_, Name, Phone, MembershipType: varchar(20), StartDate, EndDate
entity PROGRAM: _ProgramID_, Name, Schedule: varchar(60), MonthlyFee
entity TRAINER: _TrainerID_, Name, Specialization, Salary
weak SESSION: _SessionDate_, Topic
rel ENROLLS_IN: MEMBER N, PROGRAM N; JoinDate
rel LEADS: TRAINER 1, PROGRAM N total
ident SESSION_OF: PROGRAM 1, SESSION N total
rel ATTENDS: MEMBER N, SESSION N; Status: varchar(10)`],
cars: ['Case 5 · Car rental', `entity CUSTOMER: _CustomerID_, Name, Phone, Address, LicenseNo^
entity VEHICLE: _PlateNo_, Model, Brand, Year, DailyPrice
entity RENTAL: _RentalID_, StartDate, ReturnDate, TotalCost
entity PAYMENT: _PaymentID_, PayDate, Method: varchar(20), Amount
weak MAINTENANCE: _MaintDate_, Description
rel MAKES: CUSTOMER 1, RENTAL N total
rel RENTED_IN: VEHICLE 1, RENTAL N total
rel PAYS: RENTAL 1, PAYMENT 1 total
ident SERVICE_OF: VEHICLE 1, MAINTENANCE N total`],
university: ['University (lab example)', `entity DEPARTMENT: _DeptID_, Name
entity COURSE: _CourseCode_: varchar(10), Title
entity MODULE: _ModuleCode_: varchar(10), Title, Credits
entity STUDENT: _StudentID_, Name, Email
entity LECTURER: _LecturerID_, Name, Office: varchar(10)
rel OFFERS: DEPARTMENT 1, COURSE N total
rel MADE_OF: COURSE 1, MODULE N total
rel ENROLLED: STUDENT N total, COURSE 1
rel TAKES: STUDENT N, MODULE N; Mark: decimal(5,2)
rel TEACHES: LECTURER 1, MODULE N total
rel MEMBER_OF: LECTURER N total, DEPARTMENT 1
rel TUTORS: LECTURER 1, STUDENT N`],
employees: ['EERD · Employee types', `entity EMPLOYEE: _Ssn_, Name(Fname, Minit: char(1), Lname), Birthdate, Address
entity SECRETARY: TypingSpeed
entity TECHNICIAN: TGrade: varchar(10)
entity ENGINEER: EngType: varchar(30)
entity DEPARTMENT: _Dno_, Dname
rel WORKS_IN: EMPLOYEE N total, DEPARTMENT 1
isa EMPLOYEE: SECRETARY, TECHNICIAN, ENGINEER; disjoint, partial, JobType`],
vehicles: ['EERD · Vehicles', `entity VEHICLE: _VehicleID_, Price, EngineSize: decimal(4,1), Make: varchar(30)
entity CAR: NoOfPassengers: int
entity TRUCK: Capacity: decimal(8,2), CabType: varchar(20)
isa VEHICLE: CAR, TRUCK; disjoint, partial, VehicleType`],
patients: ['EERD · Hospital patients', `entity PATIENT: _PatientID_, Name, AdmitDate
entity OUTPATIENT: CheckbackDate: date
entity RESIDENT_PATIENT: DateDischarged: date
entity PHYSICIAN: _PhysicianID_, Name
entity BED: _BedID_, Ward: varchar(20)
rel CARED_FOR_BY: PATIENT N total, PHYSICIAN 1
rel ASSIGNED: RESIDENT_PATIENT 1 total, BED 1
isa PATIENT: OUTPATIENT, RESIDENT_PATIENT; disjoint, total, PatientType`],
supply: ['Ternary · Supply', `entity SUPPLIER: _SupplierID_, Name, Location
entity PRODUCT: _ProductID_, Name
entity PROJECT: _ProjectID_, Name
rel SUPPLY: SUPPLIER N, PRODUCT N, PROJECT N; Quantity`],
factory: ['Products and components', `entity PRODUCT: _ProductID_, Name, Quantity
entity COMPONENT: _ComponentID_, Name, Description
entity SUPPLIER: _SupplierID_, Name, Phone
rel MADE_OF: PRODUCT N total, COMPONENT N
rel SUPPLIED_BY: COMPONENT N total, SUPPLIER N`]
};
const COMPANY = `CREATE TABLE DEPARTMENT (
  Dname          VARCHAR(25) NOT NULL,
  Dnumber        INT NOT NULL,
  Mgr_ssn        CHAR(9) NOT NULL,
  Mgr_start_date DATE,
  CONSTRAINT pk_department PRIMARY KEY (Dnumber),
  CONSTRAINT uk_dname UNIQUE (Dname),
  CONSTRAINT uk_manager UNIQUE (Mgr_ssn)
);

CREATE TABLE EMPLOYEE (
  Fname     VARCHAR(15) NOT NULL,
  Minit     CHAR(1),
  Lname     VARCHAR(15) NOT NULL,
  Ssn       CHAR(9) NOT NULL,
  Bdate     DATE,
  Address   VARCHAR(50),
  Sex       CHAR(1),
  Salary    DECIMAL(10,2),
  Super_ssn CHAR(9),
  Dno       INT NOT NULL,
  CONSTRAINT pk_employee PRIMARY KEY (Ssn),
  CONSTRAINT fk_WORKS_FOR FOREIGN KEY (Dno) REFERENCES DEPARTMENT(Dnumber)
);

CREATE TABLE DEPT_LOCATIONS (
  Dnumber   INT NOT NULL,
  Dlocation VARCHAR(15) NOT NULL,
  CONSTRAINT pk_dept_locations PRIMARY KEY (Dnumber, Dlocation),
  CONSTRAINT fk_location_department FOREIGN KEY (Dnumber) REFERENCES DEPARTMENT(Dnumber)
);

CREATE TABLE PROJECT (
  Pname     VARCHAR(25) NOT NULL,
  Pnumber   INT NOT NULL,
  Plocation VARCHAR(15),
  Dnum      INT NOT NULL,
  CONSTRAINT pk_project PRIMARY KEY (Pnumber),
  CONSTRAINT uk_pname UNIQUE (Pname),
  CONSTRAINT fk_CONTROLS FOREIGN KEY (Dnum) REFERENCES DEPARTMENT(Dnumber)
);

CREATE TABLE WORKS_ON (
  Essn  CHAR(9) NOT NULL,
  Pno   INT NOT NULL,
  Hours DECIMAL(4,1),
  CONSTRAINT pk_works_on PRIMARY KEY (Essn, Pno),
  CONSTRAINT fk_workson_employee FOREIGN KEY (Essn) REFERENCES EMPLOYEE(Ssn),
  CONSTRAINT fk_workson_project FOREIGN KEY (Pno) REFERENCES PROJECT(Pnumber)
);

CREATE TABLE DEPENDENT (
  Essn           CHAR(9) NOT NULL,
  Dependent_name VARCHAR(15) NOT NULL,
  Sex            CHAR(1),
  Bdate          DATE,
  Relationship   VARCHAR(8),
  CONSTRAINT pk_dependent PRIMARY KEY (Essn, Dependent_name),
  CONSTRAINT fk_DEPENDENTS_OF FOREIGN KEY (Essn) REFERENCES EMPLOYEE(Ssn)
);

-- data
INSERT INTO DEPARTMENT VALUES ('Research', 5, '333445555', '1988-05-22');
INSERT INTO DEPARTMENT VALUES ('Administration', 4, '987654321', '1995-01-01');
INSERT INTO DEPARTMENT VALUES ('Headquarters', 1, '888665555', '1981-06-19');

INSERT INTO EMPLOYEE VALUES ('James', 'E', 'Borg', '888665555', '1937-11-10', '450 Stone, Houston, TX', 'M', 55000, NULL, 1);
INSERT INTO EMPLOYEE VALUES ('Franklin', 'T', 'Wong', '333445555', '1955-12-08', '638 Voss, Houston, TX', 'M', 40000, '888665555', 5);
INSERT INTO EMPLOYEE VALUES ('Jennifer', 'S', 'Wallace', '987654321', '1941-06-20', '291 Berry, Bellaire, TX', 'F', 43000, '888665555', 4);
INSERT INTO EMPLOYEE VALUES ('John', 'B', 'Smith', '123456789', '1965-01-09', '731 Fondren, Houston, TX', 'M', 30000, '333445555', 5);
INSERT INTO EMPLOYEE VALUES ('Alicia', 'J', 'Zelaya', '999887777', '1968-01-19', '3321 Castle, Spring, TX', 'F', 25000, '987654321', 4);
INSERT INTO EMPLOYEE VALUES ('Ramesh', 'K', 'Narayan', '666884444', '1962-09-15', '975 Fire Oak, Humble, TX', 'M', 38000, '333445555', 5);
INSERT INTO EMPLOYEE VALUES ('Joyce', 'A', 'English', '453453453', '1972-07-31', '5631 Rice, Houston, TX', 'F', 25000, '333445555', 5);
INSERT INTO EMPLOYEE VALUES ('Ahmad', 'V', 'Jabbar', '987987987', '1969-03-29', '980 Dallas, Houston, TX', 'M', 25000, '987654321', 4);

INSERT INTO DEPT_LOCATIONS VALUES (1, 'Houston');
INSERT INTO DEPT_LOCATIONS VALUES (4, 'Stafford');
INSERT INTO DEPT_LOCATIONS VALUES (5, 'Bellaire');
INSERT INTO DEPT_LOCATIONS VALUES (5, 'Sugarland');
INSERT INTO DEPT_LOCATIONS VALUES (5, 'Houston');

INSERT INTO PROJECT VALUES ('ProductX', 1, 'Bellaire', 5);
INSERT INTO PROJECT VALUES ('ProductY', 2, 'Sugarland', 5);
INSERT INTO PROJECT VALUES ('ProductZ', 3, 'Houston', 5);
INSERT INTO PROJECT VALUES ('Computerization', 10, 'Stafford', 4);
INSERT INTO PROJECT VALUES ('Reorganization', 20, 'Houston', 1);
INSERT INTO PROJECT VALUES ('Newbenefits', 30, 'Stafford', 4);

INSERT INTO WORKS_ON VALUES ('123456789', 1, 32.5);
INSERT INTO WORKS_ON VALUES ('123456789', 2, 7.5);
INSERT INTO WORKS_ON VALUES ('666884444', 3, 40);
INSERT INTO WORKS_ON VALUES ('453453453', 1, 20);
INSERT INTO WORKS_ON VALUES ('453453453', 2, 20);
INSERT INTO WORKS_ON VALUES ('333445555', 2, 10);
INSERT INTO WORKS_ON VALUES ('333445555', 3, 10);
INSERT INTO WORKS_ON VALUES ('333445555', 10, 10);
INSERT INTO WORKS_ON VALUES ('333445555', 20, 10);
INSERT INTO WORKS_ON VALUES ('999887777', 30, 30);
INSERT INTO WORKS_ON VALUES ('999887777', 10, 10);
INSERT INTO WORKS_ON VALUES ('987987987', 10, 35);
INSERT INTO WORKS_ON VALUES ('987987987', 30, 5);
INSERT INTO WORKS_ON VALUES ('987654321', 30, 20);
INSERT INTO WORKS_ON VALUES ('987654321', 20, 15);
INSERT INTO WORKS_ON VALUES ('888665555', 20, NULL);

INSERT INTO DEPENDENT VALUES ('333445555', 'Alice', 'F', '1986-04-05', 'Daughter');
INSERT INTO DEPENDENT VALUES ('333445555', 'Theodore', 'M', '1983-10-25', 'Son');
INSERT INTO DEPENDENT VALUES ('333445555', 'Joy', 'F', '1958-05-03', 'Spouse');
INSERT INTO DEPENDENT VALUES ('987654321', 'Abner', 'M', '1942-02-28', 'Spouse');
INSERT INTO DEPENDENT VALUES ('123456789', 'Michael', 'M', '1988-01-04', 'Son');
INSERT INTO DEPENDENT VALUES ('123456789', 'Alice', 'F', '1988-12-30', 'Daughter');
INSERT INTO DEPENDENT VALUES ('123456789', 'Elizabeth', 'F', '1967-05-05', 'Spouse');

-- these keys are added after the data, because the rows refer to each other
ALTER TABLE EMPLOYEE
  ADD CONSTRAINT fk_SUPERVISION FOREIGN KEY (Super_ssn) REFERENCES EMPLOYEE(Ssn);
ALTER TABLE DEPARTMENT
  ADD CONSTRAINT fk_MANAGES FOREIGN KEY (Mgr_ssn) REFERENCES EMPLOYEE(Ssn);
`;
/* queries for the COMPANY database, by topic */
const QUERIES = [
 ['Basics', [
  ['All employees', `SELECT * FROM EMPLOYEE;`],
  ['WHERE with AND / OR', `SELECT Fname, Lname, Salary, Dno\nFROM EMPLOYEE\nWHERE (Dno = 4 AND Salary > 25000) OR (Dno = 5 AND Salary > 30000);`],
  ['DISTINCT', `SELECT DISTINCT Salary\nFROM EMPLOYEE;`],
  ['LIKE: address in Houston', `SELECT Fname, Lname, Address\nFROM EMPLOYEE\nWHERE Address LIKE '%Houston%';`],
  ['BETWEEN and ORDER BY', `SELECT Fname, Lname, Salary\nFROM EMPLOYEE\nWHERE Salary BETWEEN 30000 AND 40000\nORDER BY Salary DESC, Lname;`],
  ['IS NULL: no supervisor (Q18)', `SELECT Fname, Lname\nFROM EMPLOYEE\nWHERE Super_ssn IS NULL;`],
  ['CASE and AS', `SELECT Fname, Salary,\n  CASE WHEN Salary >= 40000 THEN 'High'\n       WHEN Salary >= 30000 THEN 'Middle'\n       ELSE 'Low' END AS Band\nFROM EMPLOYEE;`]]],
 ['Joins', [
  ['Research employees (Q1)', `SELECT Fname, Lname, Address\nFROM EMPLOYEE JOIN DEPARTMENT ON Dno = Dnumber\nWHERE Dname = 'Research';`],
  ['Three tables: Stafford projects (Q2)', `SELECT Pnumber, Dnum, Lname, Address, Bdate\nFROM PROJECT, DEPARTMENT, EMPLOYEE\nWHERE Dnum = Dnumber AND Mgr_ssn = Ssn AND Plocation = 'Stafford';`],
  ['Self join: employee and supervisor (Q8)', `SELECT E.Fname, E.Lname, S.Fname AS Sup_fname, S.Lname AS Sup_lname\nFROM EMPLOYEE AS E, EMPLOYEE AS S\nWHERE E.Super_ssn = S.Ssn;`],
  ['LEFT OUTER JOIN', `SELECT E.Lname AS Employee, S.Lname AS Supervisor\nFROM EMPLOYEE AS E LEFT OUTER JOIN EMPLOYEE AS S ON E.Super_ssn = S.Ssn;`],
  ['NATURAL JOIN', `SELECT *\nFROM DEPARTMENT NATURAL JOIN DEPT_LOCATIONS;`]]],
 ['Groups', [
  ['Aggregates for Research (Q20)', `SELECT SUM(Salary) AS Total, MAX(Salary) AS Highest, MIN(Salary) AS Lowest, AVG(Salary) AS Average\nFROM EMPLOYEE JOIN DEPARTMENT ON Dno = Dnumber\nWHERE Dname = 'Research';`],
  ['GROUP BY department (Q24)', `SELECT Dno, COUNT(*) AS Employees, AVG(Salary) AS Average\nFROM EMPLOYEE\nGROUP BY Dno;`],
  ['HAVING: projects with more than 2 (Q26)', `SELECT Pnumber, Pname, COUNT(*) AS Workers\nFROM PROJECT, WORKS_ON\nWHERE Pnumber = Pno\nGROUP BY Pnumber, Pname\nHAVING COUNT(*) > 2;`]]],
 ['Nested', [
  ['IN', `SELECT Fname, Lname\nFROM EMPLOYEE\nWHERE Ssn IN (SELECT Essn FROM WORKS_ON WHERE Pno IN (1, 2, 3));`],
  ['> ALL: above everyone in dept 5', `SELECT Lname, Fname\nFROM EMPLOYEE\nWHERE Salary > ALL (SELECT Salary FROM EMPLOYEE WHERE Dno = 5);`],
  ['Correlated: dependent with the same sex (Q16)', `SELECT E.Fname, E.Lname, D.Dependent_name\nFROM EMPLOYEE AS E JOIN DEPENDENT AS D ON E.Ssn = D.Essn\nWHERE E.Sex = D.Sex;`],
  ['NOT EXISTS: no dependents (Q6)', `SELECT Fname, Lname\nFROM EMPLOYEE\nWHERE NOT EXISTS (SELECT * FROM DEPENDENT WHERE Ssn = Essn);`],
  ['Division: works on all projects of dept 5 (Q3)', `SELECT Fname, Lname\nFROM EMPLOYEE\nWHERE NOT EXISTS (\n  (SELECT Pnumber FROM PROJECT WHERE Dnum = 5)\n  EXCEPT\n  (SELECT Pno FROM WORKS_ON WHERE Ssn = Essn));`]]],
 ['Sets', [
  ['UNION', `SELECT Essn AS Ssn FROM WORKS_ON WHERE Pno = 1\nUNION\nSELECT Mgr_ssn FROM DEPARTMENT;`],
  ['INTERSECT: employees with dependents', `SELECT Ssn FROM EMPLOYEE\nINTERSECT\nSELECT Essn FROM DEPENDENT;`],
  ['MINUS / EXCEPT: without dependents', `SELECT Ssn FROM EMPLOYEE\nMINUS\nSELECT Essn FROM DEPENDENT;`]]],
 ['Change data', [
  ['INSERT', `INSERT INTO EMPLOYEE (Fname, Minit, Lname, Ssn, Bdate, Address, Sex, Salary, Super_ssn, Dno)\nVALUES ('Nour', 'A', 'Hassan', '555443333', '1999-03-02', '12 Nile St, Cairo', 'F', 32000, '333445555', 5);`],
  ['UPDATE: 10 % raise for project ProductX', `UPDATE EMPLOYEE\nSET Salary = 1.1 * Salary\nWHERE Ssn IN (SELECT Essn FROM WORKS_ON JOIN PROJECT ON Pno = Pnumber WHERE Pname = 'ProductX');\nSELECT Fname, Salary FROM EMPLOYEE;`],
  ['DELETE', `DELETE FROM DEPENDENT\nWHERE Relationship = 'Son';\nSELECT * FROM DEPENDENT;`],
  ['ALTER TABLE: add a column', `ALTER TABLE EMPLOYEE ADD Job VARCHAR(12) DEFAULT 'Staff';\nSELECT Fname, Job FROM EMPLOYEE;`],
  ['CREATE VIEW', `CREATE VIEW DEPT_INFO AS\nSELECT Dname, COUNT(*) AS No_of_emps, SUM(Salary) AS Total_sal\nFROM DEPARTMENT, EMPLOYEE\nWHERE Dnumber = Dno\nGROUP BY Dname;\nSELECT * FROM DEPT_INFO;`]]]
];
/* practice on the COMPANY database: the answer is compared by its rows, so any correct query passes */
const TASKS = [
 ['Show the first name, last name and salary of every employee in department 4.', `SELECT Fname, Lname, Salary FROM EMPLOYEE WHERE Dno = 4`, 'One table: choose the columns after SELECT and the condition after WHERE.'],
 ['Show the names of the female employees who earn 25,000 or more, highest salary first.', `SELECT Fname, Lname FROM EMPLOYEE WHERE Sex = 'F' AND Salary >= 25000 ORDER BY Salary DESC`, 'Two conditions with AND, then ORDER BY … DESC.', true],
 ['Show each project name with the name of the department that controls it.', `SELECT Pname, Dname FROM PROJECT JOIN DEPARTMENT ON Dnum = Dnumber`, 'Join PROJECT and DEPARTMENT: the foreign key is Dnum.'],
 ['Show the last name of each department manager with the department name.', `SELECT Dname, Lname FROM DEPARTMENT JOIN EMPLOYEE ON Mgr_ssn = Ssn`, 'Mgr_ssn in DEPARTMENT points at Ssn in EMPLOYEE.'],
 ['Show the last names of the employees who work on ProductX and the hours they work on it.', `SELECT Lname, Hours FROM EMPLOYEE JOIN WORKS_ON ON Ssn = Essn JOIN PROJECT ON Pno = Pnumber WHERE Pname = 'ProductX'`, 'Three tables: EMPLOYEE, WORKS_ON and PROJECT.'],
 ['How many employees does each department have? Show the department name and the count.', `SELECT Dname, COUNT(*) FROM DEPARTMENT JOIN EMPLOYEE ON Dnumber = Dno GROUP BY Dname`, 'Join, then GROUP BY the department name and COUNT(*).'],
 ['Show the department numbers whose average salary is above 32,000.', `SELECT Dno FROM EMPLOYEE GROUP BY Dno HAVING AVG(Salary) > 32000`, 'A condition on a group goes in HAVING, not in WHERE.'],
 ['Show the last names of the employees who have no dependents.', `SELECT Lname FROM EMPLOYEE WHERE NOT EXISTS (SELECT * FROM DEPENDENT WHERE Essn = Ssn)`, 'NOT EXISTS, NOT IN, EXCEPT or a LEFT JOIN with IS NULL all work.'],
 ['Show the last name of every employee with the last name of the supervisor. Keep the ones who have no supervisor.', `SELECT E.Lname, S.Lname FROM EMPLOYEE E LEFT JOIN EMPLOYEE S ON E.Super_ssn = S.Ssn`, 'Join EMPLOYEE with itself, and use LEFT JOIN so nobody is lost.'],
 ['Show the last names of the employees who earn more than the average salary.', `SELECT Lname FROM EMPLOYEE WHERE Salary > (SELECT AVG(Salary) FROM EMPLOYEE)`, 'Put SELECT AVG(Salary) … in brackets inside WHERE.'],
 ['Show the total hours worked on each project (name and total), including only projects with more than 40 hours.', `SELECT Pname, SUM(Hours) FROM PROJECT JOIN WORKS_ON ON Pnumber = Pno GROUP BY Pname HAVING SUM(Hours) > 40`, 'GROUP BY the project, then HAVING SUM(Hours) > 40.'],
 ['Show the last names of the employees who work on every project that John Smith works on (Smith is one of them).', `SELECT Lname FROM EMPLOYEE E WHERE NOT EXISTS (SELECT Pno FROM WORKS_ON JOIN EMPLOYEE S ON Essn = S.Ssn WHERE S.Lname = 'Smith' EXCEPT SELECT Pno FROM WORKS_ON WHERE Essn = E.Ssn)`, 'This is division: there is no project of Smith that this employee does not work on.']
];
const ALGEBRA = [
 ['σ · employees of department 4', `σ Dno = 4 (EMPLOYEE)`],
 ['σ with AND / OR', `σ (Dno = 4 AND Salary > 25000) OR (Dno = 5 AND Salary > 30000) (EMPLOYEE)`],
 ['π · names and salaries', `π Lname, Fname, Salary (EMPLOYEE)`],
 ['π removes duplicates', `π Sex, Salary (EMPLOYEE)`],
 ['In steps, with ←', `DEP5_EMPS ← σ Dno = 5 (EMPLOYEE)\nRESULT ← π Fname, Lname, Salary (DEP5_EMPS)`],
 ['ρ · rename the attributes', `TEMP ← σ Dno = 5 (EMPLOYEE)\nR(First_name, Last_name, Salary) ← π Fname, Lname, Salary (TEMP)`],
 ['∪ · works in 5 or supervises someone in 5', `DEP5_EMPS ← σ Dno = 5 (EMPLOYEE)\nRESULT1 ← π Ssn (DEP5_EMPS)\nRESULT2(Ssn) ← π Super_ssn (DEP5_EMPS)\nRESULT ← RESULT1 ∪ RESULT2`],
 ['× then σ · female employees and dependents', `FEMALE_EMPS ← σ Sex = 'F' (EMPLOYEE)\nEMPNAMES ← π Fname, Lname, Ssn (FEMALE_EMPS)\nEMP_DEPENDENTS ← EMPNAMES × DEPENDENT\nACTUAL_DEPS ← σ Ssn = Essn (EMP_DEPENDENTS)\nRESULT ← π Fname, Lname, Dependent_name (ACTUAL_DEPS)`],
 ['⋈ · manager of each department', `π Dname, Lname, Fname (DEPARTMENT ⋈[Mgr_ssn = Ssn] EMPLOYEE)`],
 ['* · natural join', `DEPARTMENT * DEPT_LOCATIONS`],
 ['Q1 · Research employees', `π Fname, Lname, Address (σ Dname = 'Research' (DEPARTMENT ⋈[Dnumber = Dno] EMPLOYEE))`],
 ['Q2 · Stafford projects', `STAFFORD_PROJS ← σ Plocation = 'Stafford' (PROJECT)\nCONTR_DEPTS ← STAFFORD_PROJS ⋈[Dnum = Dnumber] DEPARTMENT\nPROJ_DEPT_MGRS ← CONTR_DEPTS ⋈[Mgr_ssn = Ssn] EMPLOYEE\nRESULT ← π Pnumber, Dnum, Lname, Address, Bdate (PROJ_DEPT_MGRS)`],
 ['Q6 · employees with no dependents ( − )', `ALL_EMPS ← π Ssn (EMPLOYEE)\nEMPS_WITH_DEPS(Ssn) ← π Essn (DEPENDENT)\nEMPS_WITHOUT_DEPS ← ALL_EMPS − EMPS_WITH_DEPS\nRESULT ← π Lname, Fname (EMPS_WITHOUT_DEPS * EMPLOYEE)`],
 ['÷ · on all the projects of Smith', `SMITH ← σ Fname = 'John' AND Lname = 'Smith' (EMPLOYEE)\nSMITH_PNOS ← π Pno (WORKS_ON ⋈[Essn = Ssn] SMITH)\nSSN_PNOS ← π Essn, Pno (WORKS_ON)\nSSNS(Ssn) ← SSN_PNOS ÷ SMITH_PNOS\nRESULT ← π Fname, Lname (SSNS * EMPLOYEE)`],
 ['⟕ · every employee, and the department they manage', `π Fname, Minit, Lname, Dname (EMPLOYEE ⟕[Ssn = Mgr_ssn] DEPARTMENT)`],
 ['ℱ · count and average salary', `ℱ COUNT(Ssn), AVERAGE(Salary) (EMPLOYEE)`],
 ['ℱ with grouping', `Dno ℱ COUNT(Ssn) → No_of_employees, AVERAGE(Salary) → Average_sal (EMPLOYEE)`],
 ['Self join with ρ', `π E.Lname, S.Lname (ρ E (EMPLOYEE) ⋈[E.Super_ssn = S.Ssn] ρ S (EMPLOYEE))`]
];
const NORMAL = [
 ['EMP_PROJ · 1NF → 2NF', 'EMP_PROJ(Ssn, Pnumber, Hours, Ename, Pname, Plocation)', 'Ssn, Pnumber -> Hours\nSsn -> Ename\nPnumber -> Pname, Plocation'],
 ['EMP_DEPT · 2NF → 3NF', 'EMP_DEPT(Ename, Ssn, Bdate, Address, Dnumber, Dname, Dmgr_ssn)', 'Ssn -> Ename, Bdate, Address, Dnumber\nDnumber -> Dname, Dmgr_ssn'],
 ['LOTS · two candidate keys', 'LOTS(Property_id, County_name, Lot, Area, Price, Tax_rate)', 'Property_id -> County_name, Lot, Area, Price, Tax_rate\nCounty_name, Lot -> Property_id, Area, Price, Tax_rate\nCounty_name -> Tax_rate\nArea -> Price'],
 ['TEACH · 3NF but not BCNF', 'TEACH(Student, Course, Instructor)', 'Student, Course -> Instructor\nInstructor -> Course'],
 ['Projects and managers', 'PROJECT(ProjectNum, ProjectTitle, ProjectMgr, Phone)', 'ProjectNum -> ProjectTitle, ProjectMgr\nProjectMgr -> Phone'],
 ['Part stock', 'PART_STOCK(Part, Warehouse, Quantity, Warehouse_address)', 'Part, Warehouse -> Quantity\nWarehouse -> Warehouse_address'],
 ['Letters: R(A, B, C, D, E)', 'R(A, B, C, D, E)', 'A -> B\nB -> C\nCD -> E']
];
const TABLES = [
 ['Employee projects', 'EmployeeID | Name | Project | Time\nE33 | Farah | 30-452, 30-382, 32-244 | 0.05, 0.35, 0.60\nE35 | Mena | 30-452, 31-238 | 0.15, 0.80\nE36 | Karim | 35-152 | 0.90\nE38 | Omar | 36-272 | 0.75\nE40 | Walid | 31-238, 31-241 | 0.20, 0.70'],
 ['Sport shop', 'Product | Brand | Color | Size | Price | Quantity\nFootball Shirt | Adidas | White, Blue, Red | S, M, L | 100, 200, 300 | 1, 2, 3\nHoody | Nike | Orange | One size | 400 | 4\nJacket | Adidas | Green | M, XL | 1000 | 2, 2'],
 ['Employee degrees', 'EmpNum | EmpPhone | EmpDegrees\n123 | 233-9876 | \n333 | 233-1231 | BA, BSc, PhD\n679 | 233-1231 | BSc, MSc']
];
root.dbdata = {ERD, COMPANY, QUERIES, TASKS, ALGEBRA, NORMAL, TABLES};
if (typeof module !== 'undefined') module.exports = root.dbdata;
})(typeof window !== 'undefined' ? (window.EC = window.EC || {}) : this);
