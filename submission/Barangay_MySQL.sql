
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `auditevent` (
  `auditId` int NOT NULL AUTO_INCREMENT,
  `subject` varchar(80) DEFAULT NULL,
  `action` varchar(100) NOT NULL,
  `resource` varchar(255) NOT NULL,
  `recordedAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`auditId`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `documentrequest` (
  `RequestID` int NOT NULL AUTO_INCREMENT,
  `ResidentID` int NOT NULL,
  `DocumentTypeID` int NOT NULL,
  `ProcessedByStaffID` int DEFAULT NULL,
  `RequestedAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `Status` enum('Pending','Approved','Rejected','Ready','Claimed') NOT NULL DEFAULT 'Pending',
  PRIMARY KEY (`RequestID`),
  KEY `IDX_80603c2b948378e6bc5d2d65fc` (`ResidentID`),
  KEY `FK_c307823ab274ae10c96bf5d96ac` (`ProcessedByStaffID`),
  KEY `FK_1bc578a51a4c78dc22d5f64552b` (`DocumentTypeID`),
  CONSTRAINT `FK_1bc578a51a4c78dc22d5f64552b` FOREIGN KEY (`DocumentTypeID`) REFERENCES `documenttype` (`DocumentTypeID`) ON DELETE RESTRICT,
  CONSTRAINT `FK_80603c2b948378e6bc5d2d65fc0` FOREIGN KEY (`ResidentID`) REFERENCES `resident` (`ResidentID`) ON DELETE RESTRICT,
  CONSTRAINT `FK_c307823ab274ae10c96bf5d96ac` FOREIGN KEY (`ProcessedByStaffID`) REFERENCES `staff` (`StaffID`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `documenttype` (
  `DocumentTypeID` int NOT NULL AUTO_INCREMENT,
  `DocumentName` varchar(100) NOT NULL,
  `Description` varchar(255) DEFAULT NULL,
  `isActive` tinyint NOT NULL DEFAULT '1',
  PRIMARY KEY (`DocumentTypeID`),
  UNIQUE KEY `IDX_e50f0d53d19cb1c3e497fb9804` (`DocumentName`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `emaildelivery` (
  `notificationId` int NOT NULL,
  `state` varchar(20) NOT NULL,
  `attemptedAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `providerId` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`notificationId`),
  CONSTRAINT `FK_a780399378c62695a0868e300b8` FOREIGN KEY (`notificationId`) REFERENCES `notification` (`NotificationID`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `notification` (
  `NotificationID` int NOT NULL AUTO_INCREMENT,
  `RequestID` int NOT NULL,
  `Message` varchar(500) NOT NULL,
  `SentAt` datetime DEFAULT NULL,
  `DeliveryStatus` enum('Pending','Sent','Failed') NOT NULL DEFAULT 'Pending',
  PRIMARY KEY (`NotificationID`),
  KEY `IDX_f223a741ec0e234b5b3d6feee2` (`RequestID`),
  CONSTRAINT `FK_f223a741ec0e234b5b3d6feee23` FOREIGN KEY (`RequestID`) REFERENCES `documentrequest` (`RequestID`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `requestattachment` (
  `AttachmentID` int NOT NULL AUTO_INCREMENT,
  `RequestID` int NOT NULL,
  `FileName` varchar(255) NOT NULL,
  `FilePath` varchar(500) NOT NULL,
  `UploadedAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `contentType` varchar(80) NOT NULL,
  PRIMARY KEY (`AttachmentID`),
  UNIQUE KEY `IDX_afe0cb194e7ce62a1dd5863de9` (`FilePath`),
  KEY `IDX_67370bbb95e96842578dda30ab` (`RequestID`),
  CONSTRAINT `FK_67370bbb95e96842578dda30ab0` FOREIGN KEY (`RequestID`) REFERENCES `documentrequest` (`RequestID`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `resident` (
  `ResidentID` int NOT NULL AUTO_INCREMENT,
  `FullName` varchar(120) NOT NULL,
  `Email` varchar(150) NOT NULL,
  `PasswordHash` varchar(255) NOT NULL,
  `Address` varchar(255) NOT NULL,
  `isActive` tinyint NOT NULL DEFAULT '1',
  PRIMARY KEY (`ResidentID`),
  UNIQUE KEY `IDX_2315df200af31fc8bf484daf03` (`Email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `session` (
  `sessionId` varchar(36) NOT NULL,
  `subject` varchar(80) NOT NULL,
  `expiresAt` datetime NOT NULL,
  PRIMARY KEY (`sessionId`),
  KEY `IDX_d6ffd81ff21f64dc70a776e42a` (`subject`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff` (
  `StaffID` int NOT NULL AUTO_INCREMENT,
  `FullName` varchar(120) NOT NULL,
  `Email` varchar(150) NOT NULL,
  `PasswordHash` varchar(255) NOT NULL,
  `Role` enum('Staff','Admin') NOT NULL,
  `isActive` tinyint NOT NULL DEFAULT '1',
  PRIMARY KEY (`StaffID`),
  UNIQUE KEY `IDX_e9216c9ba85846422a6c57c160` (`Email`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `storedupload` (
  `filePath` varchar(100) NOT NULL,
  `subject` varchar(80) NOT NULL,
  `requestId` int NOT NULL,
  `contentType` varchar(80) NOT NULL,
  `fileName` varchar(255) NOT NULL,
  PRIMARY KEY (`filePath`),
  KEY `FK_9947a5b0b429d16f62bcf04d77e` (`requestId`),
  CONSTRAINT `FK_9947a5b0b429d16f62bcf04d77e` FOREIGN KEY (`requestId`) REFERENCES `documentrequest` (`RequestID`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

INSERT INTO `documenttype` VALUES (1,'Barangay Clearance','Barangay clearance certificate',1),(2,'Certificate of Residency','Proof of residency',1),(3,'Certificate of Indigency','Certificate for assistance applications',1);
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

